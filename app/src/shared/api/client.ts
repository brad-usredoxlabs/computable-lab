/**
 * API client for the computable-lab kernel.
 * All server responses are treated as authoritative.
 */

import type {
  RecordEnvelope,
  RecordResponse,
  RecordsResponse,
  SchemaInfo,
  SchemasResponse,
  WriteResponse,
} from '../../types/kernel'
import type { ProtocolAuthoringRequest, ProtocolAuthoringView, ProtocolAuthoringState, ProtocolAcceptanceView, ProtocolAcceptanceRequest } from '../../types/protocolWorkbench'
import type { DesignCatalog, DesignDraft, DesignScope } from '../../knowledge/inquiry/design'
import type { UISpec, UISpecResponse, RecordWithUIResponse, EditorProjectionResponse } from '../../types/uiSpec'
import type { PlatformManifest } from '../../types/platformRegistry'
import type { LabwareDefinitionSearchHit, LabwareTemplate } from '../../types/labware'
import type {
  ConfigResponse,
  ConfigPatchResponse,
  AiConnectionTestRequest,
  AiConnectionTestResponse,
} from '../../types/config'
import type {
  CreateIngestionJobRequest,
  IngestionJobDetail,
  IngestionJobListResponse,
  IngestionPublishResult,
  SourceKindSuggestion,
  RunMappingResponse,
  IssueExplanation,
} from '../../types/ingestion'
import type {
  PromoteContextRequest,
  PromoteContextResponse,
  LibraryAssetListResponse,
} from '../../types/reuse'
import type {
  ComponentListResponse,
  ComponentCreateRequest,
  ComponentCreateResponse,
  ComponentPublishResponse,
  ComponentInstantiateResponse,
  ComponentInstanceStatusResponse,
  ComponentSuggestionResponse,
} from '../../types/componentGraph'
import type { CompositionEntryValue, ConcentrationValue } from '../../types/material'
import type { LabProfile } from '../../types/labProfile'
import type { SurfaceSpec } from '../../shared/surfaces'
import type {
  InstrumentApplianceJob,
  InstrumentApplianceJobExecutionResult,
  AiProtocolCandidateSummary,
  AiSourcePdfSummary,
} from '../../types/ai'
import type { DeckSummary, ToolsSummary, ReagentsSummary, BudgetSummary } from '../../protocol-ide/overlaySummaries.types'
import { ApiError, NetworkError } from './errors'
import { API_BASE, getCurrentUserId, getSessionToken, setSessionToken } from './base'

/**
 * === GC-FID standard library (compound-class registry) ===
 * Mirrors server/src/registry/CompoundClassRegistry.ts. A class with
 * `gcLibrary: true` is a GC standard the standard-review surface may offer.
 * The composition, its fraction basis, the components that cannot be
 * determined and the declared elution-order ASSUMPTION are all data.
 */
export interface GcCompoundClass {
  id: string
  name: string
  description?: string
  gcLibrary?: boolean
  candidates: Array<{
    compoundId: string
    name: string
    notes?: string
    chain?: string
    cas?: string
    fractionPercent?: number
    /** Structural (fatty-acid) nomenclature, e.g. "C18:2 (c9,c12)". */
    structuralNomenclature?: string
    /** Supplier reference elution time (a reference, not a measurement). */
    referenceRtMin?: number
    /** Labelled concentration of the component in the ampoule. */
    concentrationMgPerMl?: number
    /** Earlier ids this component was known by. */
    aliases?: string[]
  }>
  standard?: {
    supplier?: string
    catalogNumber?: string
    name?: string
    fractionBasis?: string
    lot?: string | null
    certificate?: string | null
  }
  unavailable?: Array<{ label: string; chain?: string; reason: string; note?: string }>
  elutionOrderAssumption?: string
  suggestedElutionOrder?: string[]
  referenceTable?: { source?: string; note?: string }
  /** Declared STARTING settings for this standard (suggestions, never applied
   *  silently). The solvent region is intentionally absent — it is declared
   *  per analysis, not per library. */
  integrationDefaults?: { areaRejectPaS?: number; note?: string }
}

/**
 * === Signature plumbing (QMS-3) ===
 * Shapes mirror the server exactly — server/src/api/handlers/SignatureHandlers.ts
 * (POST /signatures) and server/src/api/handlers/RecordHandlers.ts
 * (PUT /records/:id body-top-level `signatureRefs`). See QMS-1 decisions doc §(d).
 */
export interface SignatureSubject {
  recordId: string
  lifecycleId?: string
  targetState?: string
}

/**
 * Input for minting a signature. The signer identity ALWAYS comes from the
 * session user server-side — this type deliberately has NO signer/user field.
 * `password` is step-up re-auth: it goes in the single /signatures request
 * body only — never logged, never stashed, never echoed into errors.
 */
export interface CreateSignatureInput {
  expectedContentHash?: string
  action: string
  subjectRecordId: string
  lifecycleId?: string
  targetState?: string
  statement?: string
  password: string
}

/** 200 response of POST /signatures — bound to an immutable snapshot.
 * Primary shape carries `revisionRef` + `contentHash`; `gitCommit` is only
 * present when the subject's meta.commitSha resolves (i.e. when verified). */
export interface SignatureResult {
  success: true
  signatureId: string
  subject: {
    recordId: string
    revisionRef?: { kind: 'record'; type: 'record-revision'; id: string }
    contentHash?: string
    gitCommit?: string
  }
}

/**
 * True exactly for a step-up re-authentication failure. Server truth
 * (SignatureHandlers.ts:79-83): 403 with a uniform message that deliberately
 * never says which check missed.
 *
 * Two shapes are honoured, both grounded in code, nothing invented:
 *  1. `code === 'REAUTH_FAILED'` — the predicate the spec names, matching any
 *     error whose code carries the server's error token.
 *  2. `message.includes('REAUTH_FAILED')` — the server's ACTUAL wire shape is
 *     `{ error: 'REAUTH_FAILED', message }` (live-probed 2026-10-03; no `code`
 *     field). `errors.ts` fromResponse() builds the ApiError message as
 *     `"<error>: <message>"` and sets code from the absent `body.code`, so the
 *     token lands in `message` and code degrades to `HTTP_403`. (If the server
 *     ever emits `code`, branch 1 covers it.)
 *
 * Every other rejection stays a plain `ApiError` the caller can still read —
 * e.g. a 422 `LIFECYCLE_TRANSITION_DENIED` (lifecycle guard denial) or a 401
 * `UNAUTHENTICATED` — and must NOT be treated as "wrong password".
 */
export function isReauthFailure(error: unknown): boolean {
  return (
    ApiError.isApiError(error) &&
    error.status === 403 &&
    (error.code === 'REAUTH_FAILED' || error.message.includes('REAUTH_FAILED'))
  )
}

/** The three server rejections that mean "this signature no longer fits this document". */
export type SignatureRejection = 'STALE_SIGNATURE' | 'SIGNED_CONTENT_CHANGED' | 'SIGNATURE_TARGET_MISMATCH'

/**
 * True for a signature/revision rejection. Server truth (RecordHandlers.ts:747,750,753):
 * the wire shape is `{ error: '<TOKEN>', message }` with NO `code` field, so — exactly as with
 * REAUTH_FAILED — the token lands in ApiError.message and code degrades to HTTP_409 / HTTP_422.
 * Both branches are checked so a future server-side `code` also works.
 */
export function isSignatureRejection(error: unknown, token?: SignatureRejection): boolean {
  if (!ApiError.isApiError(error)) return false
  const all: SignatureRejection[] = ['STALE_SIGNATURE', 'SIGNED_CONTENT_CHANGED', 'SIGNATURE_TARGET_MISMATCH']
  return (token ? [token] : all).some(t => error.code === t || error.message.includes(t))
}

/**
 * === GC-12 (deliverable D) — the GC attach failure-surface error type ===
 * The server's RunSheetHandlers glue propagates GC-4's AcquisitionPackageError
 * tokens VERBATIM as `{ error: <TOKEN>, message }` (the same wire shape the
 * signature/record rejections use — the token lands in ApiError.message,
 * code degrades to an HTTP_### default). This type recovers the NAMED token
 * so the attach panel can render the per-token named message (bait #6: every
 * token in ACQUISITION_PACKAGE_ERROR_CODES has an explicit surface — no
 * conflation, no silent disable).
 *
 * The token set mirrors server/src/storage/acquisitionPackage.ts
 * ACQUISITION_PACKAGE_ERROR_CODES EXACTLY (the 8 real tokens — the spec's
 * "TRAVERSAL_BLOCKED" is the draft-time hypothesis; the merged token is
 * PACKAGE_PATH_ESCAPE / PACKAGE_SYMLINK_ESCAPE). A token NOT in the set is
 * surfaced as-is (the message still carries the server's honest wording).
 */
export const ACQUISITION_PACKAGE_CLIENT_ERROR_CODES = [
  'PACKAGE_ACQUIRING',
  'PACKAGE_SYMLINK_ESCAPE',
  'PACKAGE_PATH_ESCAPE',
  'PACKAGE_FILE_MISSING',
  'PACKAGE_NOT_A_FILE',
  'PACKAGE_HASH_MISMATCH',
  'PACKAGE_HASH_DRIFT',
  'PACKAGE_DEVICE_MISSING',
] as const

export type AcquisitionPackageClientErrorCode =
  (typeof ACQUISITION_PACKAGE_CLIENT_ERROR_CODES)[number]

export class AcquisitionPackageClientError extends Error {
  public readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'AcquisitionPackageClientError'
    this.code = code
  }
  static isAcquisitionPackageError(error: unknown): error is AcquisitionPackageClientError {
    return error instanceof AcquisitionPackageClientError
  }
}

/** The NAMED per-token message the attach panel renders (D-failure surfaces).
 *  GC-4's honest wording — each token names the EXACT cause (no conflation:
 *  a missing DEVICE is never dressed up as a missing FILE, and vice versa). */
export const ACQUISITION_PACKAGE_CLIENT_ERROR_MESSAGES: Record<string, string> = {
  PACKAGE_ACQUIRING: 'The acquisition package is still being acquired — try again in a moment.',
  PACKAGE_SYMLINK_ESCAPE: 'The acquisition directory resolves through a symbolic link that escapes the storage device — it was refused.',
  PACKAGE_PATH_ESCAPE: 'The acquisition directory escapes the storage device (a path traversal like ../ was refused).',
  PACKAGE_FILE_MISSING: 'The acquisition directory has no .D file — nothing to register.',
  PACKAGE_NOT_A_FILE: 'The acquisition path is not a directory of .D data — check the directoryKey.',
  PACKAGE_HASH_MISMATCH: 'The recorded acquisition hash does not match the .D on disk — the data changed after registration.',
  PACKAGE_HASH_DRIFT: 'The acquisition data drifted from its registered hash — it was refused, not re-verified.',
  PACKAGE_DEVICE_MISSING: 'The storage device is not configured (or not mounted) — the acquisition directory could not be read.',
}

/**
 * Recover the named token from the server's `{ error: TOKEN, message }` wire
 * shape. The token lands in ApiError.message (the "TOKEN: message" prefix the
 * ApiError.fromResponse builder produces) and/or code. A token outside the
 * known set is still returned verbatim (the message is preserved). Non-API
 * errors (network, etc.) map to a generic code so the panel never crashes.
 */
export function toAcquisitionPackageClientError(err: unknown): AcquisitionPackageClientError {
  if (AcquisitionPackageClientError.isAcquisitionPackageError(err)) return err
  let rawCode: string | undefined
  let rawMessage: string
  if (ApiError.isApiError(err)) {
    rawCode = err.code
    rawMessage = err.message
  } else if (err instanceof Error) {
    rawMessage = err.message
  } else {
    rawMessage = String(err)
  }
  // The wire shape is `{ error: TOKEN, message }`; ApiError builds the message
  // as "TOKEN: message" when the token != the text, and sets code to the body
  // code (absent → HTTP_###). The TOKEN is therefore the message prefix up to
  // the first ": " OR the code field when it is a known token.
  let token: string | undefined
  if (rawCode && (ACQUISITION_PACKAGE_CLIENT_ERROR_CODES as readonly string[]).includes(rawCode)) {
    token = rawCode
  } else {
    for (const known of ACQUISITION_PACKAGE_CLIENT_ERROR_CODES) {
      if (rawMessage === known || rawMessage.startsWith(`${known}: `)) {
        token = known
        break
      }
    }
  }
  const code = token ?? 'ACQUISITION_PACKAGE_UNKNOWN'
  const message = ACQUISITION_PACKAGE_CLIENT_ERROR_MESSAGES[token ?? ''] ?? rawMessage
  return new AcquisitionPackageClientError(code, message)
}

/** The persisted workspace session (GET/PUT /api/session). */
export interface WorkspaceSessionPayload {
  route?: string
  version: 1
  userId: string
  /** WorkspaceTab payloads minus their slot ids (see shared/session/tabId.ts). */
  tabs: unknown[]
  activeTabId: string | null
  updatedAt: string
}

export interface ProtocolContextResponse {
  projectTemplates: RecordEnvelope[]
  experimentProtocols: RecordEnvelope[]
  runMethods: RecordEnvelope[]
  promotableRunMethods: RecordEnvelope[]
  availableProtocols: RecordEnvelope[]
  /** Free-floating ingested vendor PDFs. NOT attachable — rendered with an
   *  Open action. */
  ingestedPdfs: RecordEnvelope[]
}

export interface UseProtocolInRunResponse {
  success: true
  plannedRunId: string
  methodEventGraphId: string
  runId: string
}

export interface QuantityValue {
  value: number
  unit: string
}
export type { ConcentrationValue, FormulationKind } from '../../types/material'

export interface FlexibleQuantityValue {
  value: number | string
  unit: string
}

export type IngredientMeasureMode = 'target_concentration' | 'fixed_amount' | 'qs_to_final'
export type IngredientSourceState = 'solid' | 'liquid' | 'stock_solution' | 'formulation' | 'cells' | 'other'

export interface RecipeInputRole {
  roleId: string
  roleType: string
  required?: boolean
  materialRefId?: string
  vendorProductRefId?: string
  allowedMaterialSpecRefIds?: string[]
  measureMode?: IngredientMeasureMode
  sourceState?: IngredientSourceState
  stockConcentration?: ConcentrationValue
  targetContribution?: ConcentrationValue
  requiredAmount?: QuantityValue
  molecularWeight?: {
    value: number
    unit: 'g/mol'
  }
  compositionSnapshot?: CompositionEntryValue[]
  quantity?: FlexibleQuantityValue
  constraints?: string[]
}

export interface FormulationCopilotIngredientDraft {
  ref?: MaterialRefInput
  roleType: string
  measureMode?: IngredientMeasureMode
  sourceState?: IngredientSourceState
  stockConcentration?: ConcentrationValue
  targetContribution?: ConcentrationValue
  requiredAmount?: QuantityValue
  molecularWeight?: {
    value: number
    unit: 'g/mol'
  }
  compositionSnapshot?: CompositionEntryValue[]
}

export interface FormulationCopilotDraft {
  recipeName?: string
  formulationKind?: import('../../types/material').FormulationKind
  representsMaterial?: MaterialRefInput
  totalProduced?: QuantityValue
  outputSolventRef?: MaterialRefInput
  storage?: {
    storageTemperatureC?: number
    lightSensitive?: boolean
    maxFreezeThawCycles?: number
    stabilityNote?: string
  }
  notes?: string
  ingredients: FormulationCopilotIngredientDraft[]
  steps?: Array<{ instruction: string }>
}

export interface FormulationCopilotCalculationSummary {
  label: string
  roleType: string
  measureMode?: IngredientMeasureMode
  sourceState?: IngredientSourceState
  targetContribution?: ConcentrationValue
  stockConcentration?: ConcentrationValue
  requiredAmount?: QuantityValue
  note?: string
}

export interface FormulationCopilotResponse {
  draftPatch: Partial<FormulationCopilotDraft>
  warnings: string[]
  assumptions: string[]
  calculationSummary: FormulationCopilotCalculationSummary[]
  outputComposition: CompositionEntryValue[]
}

export interface MaterialRefInput {
  kind: 'record' | 'ontology'
  id: string
  type?: string
  label?: string
  namespace?: string
  uri?: string
}


export type MaterialProfileControl = 'app-owned' | 'free-text' | 'ontology-ref' | 'local-material-required' | 'record-ref'
export type MaterialProfileLayer = 'concept' | 'formulation' | 'instance' | 'vendor-product'

export interface MaterialProfileField {
  path: string
  label: string
  widget: string
  layer: MaterialProfileLayer
  required: boolean
  control: MaterialProfileControl
  default?: unknown
  ontologies: string[]
}

export interface MaterialProfile {
  id: string
  label: string
  applies_when: { domain?: string[]; formulation_kind?: string[] }
  layers: MaterialProfileLayer[]
  fields: MaterialProfileField[]
  quick_add: string[]
}

/**
 * L2-CLARIFY-PICKER-1 P1 — the declared candidate-ranking policy for the
 * material clarification picker (app-side mirror of the server's
 * `CandidateRanking`). DATA: family rank integers + can-be-default flags + the
 * contains-section label template, served on GET /materials/profiles. Absent
 * from the response when the registry declares none (never synthesized) — the
 * comparator then keeps its resolver-emitted order (no fallback table).
 */
export interface CandidateRankingFamily {
  rank: number
  canBeDefault: boolean
}

export interface CandidateRanking {
  containsSectionLabel: string
  families: Record<string, CandidateRankingFamily>
}

export interface MaterialSearchItem {
  recordId: string
  kind: string
  title: string
  category: 'saved-stock' | 'vendor-reagent' | 'prepared-material' | 'biological-derived' | 'concept-only'
  subtitle?: string
  /** Biological signal for canonical term nodes: term.kind (organism/condition/...). */
  termKind?: string
  /** material.domain hint (e.g. cell_line) — drives the measure-rule gate. */
  domain?: string
  /** ontology CURIE of the term (NCBITaxon:10090, CLO:0020273) — picks the rule. */
  curie?: string
  /**
   * The record's OWN `material_ref` discriminator (vendor products link to a
   * material concept through the schema-required ref). ABSENT when the record
   * carries no ref — never `undefined` (exactOptionalPropertyTypes).
   */
  materialRefKind?: 'record' | 'ontology'
  /** The ref's `id`: a CURIE for `ontology`, a recordId for `record`. */
  materialRefId?: string
}

/**
 * A ranked, CURIE-typed candidate from the resolve() spine (POST /resolve).
 * Mirrors server `RankedCandidate`. A `source: 'mint'` candidate is the
 * tier-5 "create a local term" affordance and carries `mint`, not a real CURIE.
 */
export interface ResolveCandidate {
  curie: string
  label: string
  namespace: string
  tier: 0 | 1 | 2 | 3 | 4 | 5
  level: 'concept' | 'spec' | 'instance' | 'aliquot' | 'unknown'
  score: number
  source: 'canonical-term' | 'local-record' | 'oak' | 'ols4' | 'local-obo' | 'vendor' | 'mint'
  uri?: string
  /** Term definition / description text, when the source ontology or record has one. */
  definition?: string
  /** Term kind when the hit is a canonical term (material|organism|condition|...). */
  termKind?: string
  /** Material/physical domain hint when the hit carries one (e.g. cell_line). */
  domain?: string
  mint?: { label: string; domain?: string }
}

/**
 * Lifecycle of one KV pre-warm key, mirrored from the server's
 * WarmKeyStatus (PromptWarmupManager). Drives the AI panel's prefill
 * indicator.
 */
export interface AiWarmStatus {
  state: 'disabled' | 'idle' | 'pending' | 'warming' | 'warmed' | 'failed'
  promptTokens?: number
  cachedTokens?: number
  ms?: number
  warmedAt?: string
}

export interface MaterialDraftResponse {
  proposed: {
    name: string
    kind: string
    category: string
    domain: string
    concentration?: { value: number; unit: string }
    vendor?: string
    cas_number?: string
    molecular_formula?: string
  }
  ontologyMatches: Array<{ id: string; label: string; namespace: string }>
  vendorMatches: Array<{ vendor: string; catalogNumber?: string; query?: string }>
  confidence: number
  unresolvedFields: string[]
}

export interface MaterialSmartSearchResult {
  source: 'local' | 'ontology' | 'vendor'
  record: Record<string, unknown>
  matchReason: string
}

export interface MaterialSmartSearchResponse {
  results: MaterialSmartSearchResult[]
}

export interface MaterialCompositionSuggestion {
  type: 'missing_component' | 'concentration_warning' | 'ontology_issue'
  message: string
  confidence: number
}

export interface MaterialCompositionReviewResponse {
  suggestions: MaterialCompositionSuggestion[]
}

export interface MaterialDuplicateMatch {
  recordId: string
  name: string
  similarity: number
  reason: string
}

export interface MaterialDuplicateCheckResponse {
  potentialDuplicates: MaterialDuplicateMatch[]
}

export interface InstrumentDefinition {
  kind: 'instrument-definition'
  id: string
  name: string
  vendor?: string
  model?: string
  instrument_type: 'plate_reader' | 'qpcr' | 'gc_ms' | 'lc_ms' | 'microscopy' | 'other'
  supported_readout_def_refs?: MaterialRefInput[]
  tags?: string[]
}

export interface ReadoutDefinition {
  kind: 'readout-definition'
  id: string
  name: string
  instrument_type: InstrumentDefinition['instrument_type']
  mode: 'fluorescence' | 'absorbance' | 'luminescence' | 'ct' | 'peak_area' | 'image_feature' | 'other'
  channel_label?: string
  excitation_nm?: number
  emission_nm?: number
  units?: string
  proxy_ref?: MaterialRefInput
  target_ref?: MaterialRefInput
  tags?: string[]
}

export interface AssayDefinition {
  kind: 'assay-definition'
  id: string
  name: string
  assay_type: string
  instrument_type: InstrumentDefinition['instrument_type']
  readout_def_refs: MaterialRefInput[]
  target_refs?: MaterialRefInput[]
  panel_targets?: Array<{
    name: string
    target_ref?: MaterialRefInput
    readout_def_ref: MaterialRefInput
    panel_role: 'target' | 'housekeeping' | 'positive_control' | 'no_template_control' | 'reference' | 'other'
  }>
  expected_role_types?: string[]
  notes?: string
  tags?: string[]
}

export interface MeasurementContextRecord {
  kind: 'measurement-context'
  id: string
  name: string
  title?: string
  source_ref: MaterialRefInput
  equipment_ref: MaterialRefInput
  assay_def_ref?: MaterialRefInput
  readout_def_refs: MaterialRefInput[]
  timepoint?: string
  series_id?: string
  notes?: string
  tags?: string[]
  measurement_count?: number
  linked_measurement_ids?: string[]
}

export interface WellRoleAssignmentRecord {
  kind: 'well-role-assignment'
  id: string
  measurement_context_ref: MaterialRefInput
  subject_refs: MaterialRefInput[]
  well_group_ref?: MaterialRefInput
  role_family: 'sample' | 'control' | 'calibration'
  role_type: string
  readout_def_ref?: MaterialRefInput
  target_ref?: MaterialRefInput
  expected_behavior?: 'increase' | 'decrease' | 'present' | 'absent' | 'range' | 'stable' | 'none'
  context_role_ref?: MaterialRefInput
  justification?: string
  declared_at?: string
  source_versions?: Record<string, string>
  supersedes_ref?: MaterialRefInput
  calibration?: {
    standard_level?: string
    nominal_value?: number
    nominal_unit?: string
  }
  generated_context_ref?: MaterialRefInput
  generated_claim_ref?: MaterialRefInput
  generated_assertion_ref?: MaterialRefInput
  generated_evidence_ref?: MaterialRefInput
  notes?: string
}

/** Derived well-context preview (GET /semantics/well-context-preview). */
export interface WellContextPreviewResponse {
  derived: {
    subjects: string[]
    eventIds: string[]
    contents: Array<{
      event_id: string
      provenance_layer: string
      material_ref?: MaterialRefInput
      name?: string
      volume?: { value: number; unit: string }
      concentration?: { value: number; unit: string }
      mass?: { value: number; unit: string }
      count?: number
      count_estimate?: unknown
      role?: string
      phase?: string
    }>
    conditions: Array<{
      event_id: string
      kind: 'incubate' | 'wash' | 'read'
      temperature?: { value: number; unit: string }
      duration?: string
      atmosphere?: string
      rpm?: number
      co2_percent?: number
      buffer_ref?: string
      buffer_label?: string
      modality?: string
      channels?: string[]
      instrument?: string
    }>
    per_well_events: Record<string, string[]>
    heterogeneous_wells: Array<{ well_id: string; differs_from: string[]; reason: string }>
    event_graph_ref?: MaterialRefInput
    total_volume?: { value: number; unit: string }
    completeness: 'complete' | 'partial'
    missing: string[]
  }
  eventGraphRef?: MaterialRefInput
  versions: Record<string, string>
}

export interface WellGroupRecord {
  kind: 'well-group'
  id: string
  name: string
  source_ref: MaterialRefInput
  well_ids: string[]
  notes?: string
  tags?: string[]
}

export interface EventGraphSummaryRecord {
  id?: string
  name?: string
  labwares?: Array<{ labwareId?: string; name?: string; labwareType?: string }>
  events?: Array<{ event_type?: string }>
}

export interface MeasurementRow {
  well: string
  metric: string
  value: number
  channelId?: string
  unit?: string
}

export interface MeasurementRecordPayload {
  comparisonResult?: Record<string, unknown>
  kind: 'measurement'
  recordId?: string
  title?: string
  assayType?: 'qpcr' | 'plate_reader' | 'microscopy' | 'gc_ms' | 'flow' | 'other'
  eventGraphRef?: MaterialRefInput
  readEventRef?: string
  equipmentRef?: MaterialRefInput
  labwareInstanceRef?: MaterialRefInput
  measurementContextRef?: MaterialRefInput
  timepoint?: string
  seriesId?: string
  channels?: Array<{ channelId: string }>
  shape?: { wells?: number; channels?: number }
  data?: MeasurementRow[]
  artifacts?: Array<{
    role: string
    fileRef: {
      uri: string
      mimeType: string
      label: string
    }
  }>
  parserInfo?: {
    parserId: string
    parserVersion: string
    parsedAt: string
  }
}

export interface MeasurementParserValidationResult {
  parserId: string
  parserVersion: string
  assayType: string
  path: string
  rows: number
  channels: string[]
  shape?: {
    wells?: number
    channels?: number
  }
  data?: MeasurementRow[]
  preview?: MeasurementRow[]
}

export interface MeasurementUploadResponse {
  success: true
  path: string
  fileName: string
  size: number
  /** sha256 hex of the stored bytes — present only for binary (device-stored) uploads. */
  sha256?: string
  /** Data-reference record id (DREF-######) anchoring the bytes — binary uploads only. */
  dataReferenceId?: string
  /** 'text' = git-inbox path (today's behavior); 'binary' = unchanged bytes on the storage device. */
  mode?: 'text' | 'binary'
}

/** Match info for a record that matched in a study search result. */
export interface StudySearchMatch {
  recordId: string
  kind: string
  label: string
  path: string
  snippet?: string
}

/** One study in the search results, with its matching records and hierarchical paths. */
export interface StudySearchHit {
  studyId: string
  title: string
  matches: StudySearchMatch[]
}

/** Response from POST /api/search/projects. */
export interface SearchProjectsResponse {
  studies: StudySearchHit[]
  total: number
}

/** A run listed in the cross-study /runs endpoint. */
export interface RunListItem {
  recordId: string
  title: string
  status: string
  /** Present when the run links to a project; absent for unrooted runs. */
  studyId?: string
  studyTitle?: string
  /** Present only when the run nests under a specific experiment. */
  experimentId?: string
  experimentTitle?: string
  updatedAt: string
  startedAt?: string
}

/** Response from GET /runs. */
export interface RunsListResponse {
  runs: RunListItem[]
  total: number
}

/** Optional query filters for listRuns. */
export interface ListRunsParams {
  studyId?: string
  experimentId?: string
  status?: string
  limit?: number
  offset?: number
}

type TypedRecordEnvelope<TPayload extends object> = Omit<RecordEnvelope, 'payload'> & {
  payload: TPayload
}

/** Where a project-level material/labware usage came from (experiment + run). */
export interface InventoryUsageAnchor {
  experimentId: string
  experimentTitle: string
  runId: string
  runTitle: string
}

/** A material or labware used somewhere in the project, with its run anchors. */
export interface InventoryUsageItem {
  refId: string
  kind: string
  title: string
  anchors: InventoryUsageAnchor[]
}

export interface StudyInventoryUsageResponse {
  studyId: string
  materials: InventoryUsageItem[]
  labwares: InventoryUsageItem[]
}

export interface RunWorkspaceResponse {
  run: RecordEnvelope
  eventGraph: TypedRecordEnvelope<EventGraphSummaryRecord> | null
  measurementContexts: Array<TypedRecordEnvelope<MeasurementContextRecord>>
  wellGroups: Array<TypedRecordEnvelope<WellGroupRecord>>
  wellRoleAssignmentsByContext: Record<string, Array<TypedRecordEnvelope<WellRoleAssignmentRecord>>>
  measurements: Array<TypedRecordEnvelope<MeasurementRecordPayload>>
  claims: Array<RecordEnvelope>
  evidence: Array<RecordEnvelope>
  assertions: Array<RecordEnvelope>
  executionStates?: Map<string, { state: string; startedAt?: string; completedAt?: string; deviationNote?: string }>
}

export interface RunAnalysisBundle {
  generatedAt: string
  run: {
    recordId: string
    title?: string
    status: string
    experimentId: string
    studyId?: string
    methodEventGraphId?: string
    methodPlatform?: string
    methodVocabId?: string
  }
  eventGraph: {
    recordId: string
    name?: string
    labwares: Array<{ labwareId?: string; name?: string; labwareType?: string }>
    readEvents: Array<{ eventId: string; instrument?: string; assayRef?: string; labwareId?: string }>
  } | null
  biology: {
    wellGroups: Array<{
      recordId: string
      name: string
      sourceRefId?: string
      wellIds: string[]
      notes?: string
      tags?: string[]
    }>
    assignments: Array<{
      recordId: string
      measurementContextId?: string
      roleFamily?: string
      roleType?: string
      expectedBehavior?: string
      readoutDefRef?: { id: string; type?: string; label?: string }
      targetRef?: { id: string; type?: string; label?: string }
      subjects: Array<{ id: string; labwareId?: string; wellId?: string; label?: string }>
      notes?: string
    }>
  }
  readouts: {
    contexts: Array<{
      recordId: string
      name: string
      sourceRefId?: string
      instrument?: { id: string; type?: string; label?: string }
      assay?: { id: string; type?: string; label?: string }
      readouts: Array<{ id: string; type?: string; label?: string }>
      readEventIds: string[]
      qcControlIds: string[]
      timepoint?: string
      seriesId?: string
      notes?: string
      measurementCount: number
      linkedMeasurementIds: string[]
    }>
  }
  measurements: Array<{
    recordId: string
    title?: string
    measurementContextId?: string
    readEventRef?: string
    eventGraphRef?: string
    labwareInstanceId?: string
    metrics: string[]
    channels: string[]
    rowCount: number
    data: unknown[]
  }>
  claims: {
    bundleCounts: {
      accepted: number
      rejected: number
      draft: number
    }
    bundles: Array<{
      bundleId: string
      status: 'accepted' | 'rejected' | 'draft'
      claim: { recordId: string; statement?: string } | null
      assertions: Array<{ recordId: string; statement?: string; confidence?: unknown }>
      evidence: Array<{ recordId: string; title?: string; quality?: unknown }>
    }>
  }
}

export interface CreateMeasurementContextRequest {
  name?: string
  sourceRef: MaterialRefInput
  equipmentRef: MaterialRefInput
  assayDefRef?: MaterialRefInput
  readoutDefRefs: MaterialRefInput[]
  timepoint?: string
  seriesId?: string
  notes?: string
  tags?: string[]
}

/** Controls Plan 2 — typed Observable union (mirrors
 * server/src/semantics/evaluateControls.ts). */
export interface ControlObservableRawReadout {
  kind: 'raw-readout'
  measurementContextRef: MaterialRefInput
  readoutDefRef: MaterialRefInput
  measurementRef?: MaterialRefInput
}

export interface ControlObservableAnalysisArtifact {
  kind: 'analysis-artifact'
  analysisRunRef: MaterialRefInput
  artifactRef: MaterialRefInput
  selector?: { targetRef?: MaterialRefInput; channel?: string; gateId?: string; compoundSet?: string }
}

export type ControlObservable = ControlObservableRawReadout | ControlObservableAnalysisArtifact

/** Controls Plan 3 (M1) — prior accepted control pattern (GET /semantics/control-patterns). */
export interface ControlPattern {
  assignmentId: string
  contextRef?: MaterialRefInput
  roleFamily: string
  roleType: string
  expectedBehavior?: string
  justification?: string
  contextRoleRef?: MaterialRefInput
  readoutDefRef?: MaterialRefInput
  observable: { mode?: string; excitationNm?: number; emissionNm?: number; channelLabel?: string }
  signature: string
  score: number
  declaredAt?: string
}

export interface ControlPatternLookupResponse {
  signature: string
  patterns: ControlPattern[]
}

/** Controls Plan 3 (M2) — compiled control proposal (POST /semantics/control-translation/propose). */
export interface ControlTranslationProposal {
  description: string
  role: { roleType: string; roleFamily: 'control' }
  targetTerm?: string
  mechanism: Array<{ eventId: string; label: string; role?: string; provenanceLayer: string; conceptId: string }>
  observable: {
    binding: 'explicit' | 'spectral-match' | 'single-channel' | 'unresolved'
    channel?: { id: string; label?: string; mode?: string; excitationNm?: number; emissionNm?: number }
    indicator?: { name: string; excitationNm?: number; emissionNm?: number; source?: string; eventId: string }
  }
  expectedBehavior?: string
  warnings: Array<{ code: string; message: string }>
  gaps: Array<{ code: string; message: string }>
  epistemicSources: Array<{ field: string; source: string; detail?: string }>
  labMemory: ControlPattern[]
  signature: string
}

export interface ControlTranslationResponse {
  proposal: ControlTranslationProposal
}

export interface ControlEvaluationRequestBody {
  requestId?: string
  observable: ControlObservable
  assignmentId?: string
  comparatorAssignmentId?: string
  sourceVersions?: Record<string, string>
  evaluator?: string
}

export interface ControlStatsView {
  n: number
  mean: number
  sd: number | null
  cvPercent: number | null
  min: number | null
  max: number | null
}

export interface ControlComparatorView {
  roleType: string
  assignmentId?: string
  channelKey: string
  stats: ControlStatsView
  values: Array<{ well: string; value: number }>
}

export interface ControlEvaluationView {
  observable: ControlObservable
  assignment?: { kind: 'record'; id: string; type: string }
  assertionRef?: MaterialRefInput
  roleType?: string
  subjects: string[]
  channelKey: string
  evaluator: string
  assessment: 'supports' | 'refutes' | 'inconclusive'
  diagnostic: string
  subject?: ControlStatsView
  comparator?: ControlComparatorView
  foldChange: number | null
  delta: number | null
  missingWells: string[]
  coverage: number | null
  sourcePins: MaterialRefInput[]
  readout?: MaterialRefInput
  contextRef?: MaterialRefInput
}

export interface ControlEvaluationPreviewResponse {
  evaluation: ControlEvaluationView
  versions: Record<string, string>
}

export interface ControlEvaluationPublishResponse {
  success: true
  evidenceId: string
  created: boolean
  assessment: 'supports' | 'refutes' | 'inconclusive'
}

export interface CreateWellRoleAssignmentRequest {
  requestId?: string
  measurementContextRef: MaterialRefInput
  subjectRefs: MaterialRefInput[]
  roleFamily: 'sample' | 'control' | 'calibration'
  roleType: string
  readoutDefRef?: MaterialRefInput
  targetRef?: MaterialRefInput
  expectedBehavior?: 'increase' | 'decrease' | 'present' | 'absent' | 'range' | 'stable' | 'none'
  calibration?: {
    standardLevel?: string
    nominalValue?: number
    nominalUnit?: string
  }
  notes?: string
  groupName?: string
  contextRoleRef?: MaterialRefInput
  justification?: string
  sourceVersions?: Record<string, string>
  supersedesRef?: MaterialRefInput
  /** Controls Plan 3 (M2): per-field epistemic sources from the control
   * translator; ride the generated CTX-* properties (declared carrier). */
  epistemicSources?: Array<{ field: string; source: string; detail?: string }>
}

export interface CreateWellGroupRequest {
  name: string
  sourceRef: MaterialRefInput
  wellIds: string[]
  notes?: string
  tags?: string[]
}

export interface MeasurementIngestRequest {
  equipmentRef?: MaterialRefInput
  labwareInstanceRef?: MaterialRefInput
  eventGraphRef?: MaterialRefInput
  measurementContextRef?: MaterialRefInput
  readEventRef?: string
  timepoint?: string
  seriesId?: string
  parserId?: string
  rawData: {
    path: string
  }
}

export interface MaterialInstanceCreateRequest {
  name?: string
  materialRef?: MaterialRefInput
  materialSpecRef?: MaterialRefInput
  vendorProductRef?: MaterialRefInput
  parentMaterialInstanceRef?: MaterialRefInput
  preparedOn?: string
  concentration?: ConcentrationValue
  volume?: QuantityValue
  lot?: Record<string, unknown>
  storage?: Record<string, unknown>
  status?: string
  tags?: string[]
  biologicalState?: Record<string, unknown>
  derivedState?: Record<string, unknown>
  derivationRef?: MaterialRefInput
}

export interface MaterialDerivationCreateRequest {
  name?: string
  derivationType?: string
  inputs?: MaterialRefInput[]
  protocolRef?: MaterialRefInput
  sourceEventGraphRef?: MaterialRefInput
  conditions?: Record<string, unknown>
  notes?: string
  output?: MaterialInstanceCreateRequest
}

export interface PromoteMaterialFromContextRequest {
  sourceContextIds: string[]
  outputMode?: 'prepared-material' | 'biological-material' | 'derived-material'
  name?: string
  materialRef?: MaterialRefInput
  materialSpecRef?: MaterialRefInput
  vendorProductRef?: MaterialRefInput
  derivationType?: string
  preparedOn?: string
  volume?: QuantityValue
  storage?: Record<string, unknown>
  lot?: Record<string, unknown>
  notes?: string
  biologicalState?: Record<string, unknown>
  derivedState?: Record<string, unknown>
}

export interface LabSettings {
  materialTracking: {
    mode: 'relaxed' | 'tracked'
    allowAdHocEventInstances: boolean
  }
  policyBundleId: string
  activePolicyBundle: {
    id: string
    label: string
    level: number
    description?: string
  } | null
  /**
   * OLS ontology slugs the editor should search when looking up
   * materials. When omitted, the editor falls back to
   * `MATERIAL_OLS_ONTOLOGIES` (chebi/ncbitaxon/uberon/go/ncit/cl) — the
   * sensible default for a typical lab. Tenants in non-chemistry
   * domains can drop entries they don't care about or add ontologies
   * the default list misses (e.g., EFO for clinical work, PO for
   * plant biology).
   */
  searchOntologies?: string[]
  /**
   * Policy bundles the server reports as available. The selector renders
   * these directly — there is no frontend fallback catalog.
   */
  availablePolicyBundles?: Array<{
    id: string
    label: string
    level: number
    description?: string
  }>
}

export interface OwnershipPolicyKindRule {
  owner: 'creator' | 'lab'
  visibility: 'private' | 'shared' | 'public'
  filedTo: 'none' | 'active-project'
  editRoles: string[]
  shareTargets: string[]
  defaultGrants?: Array<{ principalType: 'user' | 'group' | 'project'; principalId: string; role: string }>
  publishRole?: string
}

export interface OwnershipPolicyDocView {
  recordId: string
  scope: { type: 'lab' | 'project'; id: string }
  labOwnerUserId: string
  fallback: OwnershipPolicyKindRule
  /** KEYED MAP keyed by kind (server coerces the payload array — OwnershipPolicyService.ts:46). */
  kindRules: Record<string, OwnershipPolicyKindRule>
}

export interface OwnershipPolicyResponse {
  record: RecordEnvelope | null
  resolved: OwnershipPolicyDocView | null
  defaults?: null   // present-null only on the handler's not-found branch (:78-79)
}

/**
 * QMS8-A — GET /settings/permissions aggregate (read-only org-chart view).
 * Mirrors the server PermissionsHandlers views exactly: grants come from the
 * same store read RoleResolver uses; lifecycles echo the LOADED lifecycle
 * specs (declaredRoles = distinct transition roles); coverage/bundle echo the
 * loaded registry + config and may be null (honest degradation).
 */
export interface PermissionsGrantView {
  recordId: string
  userId: string
  roles: string[]
  lifecycleId?: string
  grantedBy?: string
  notes?: string
  label?: string
}

export interface PermissionsLifecycleView {
  id: string
  declaredRoles: string[]
  kinds: string[]
}

export interface PermissionsCoverageView {
  lifecycleId: string
  kinds: string[]
}

export interface PermissionsBundleView {
  policyBundleId: string
  label?: string
  level?: number
}

export interface PermissionsResponse {
  grants: PermissionsGrantView[]
  lifecycles: PermissionsLifecycleView[]
  coverage: PermissionsCoverageView | null
  bundle: PermissionsBundleView | null
}

export interface FormulationSummary {
  recipeId: string
  recipeName: string
  recipeTags: string[]
  outputSpec: {
    id: string
    name: string
    materialId?: string
    materialName?: string
    vendorProductId?: string
    vendorProductLabel?: string
    formulationKind?: import('../../types/material').FormulationKind
    concentration?: ConcentrationValue
    composition?: CompositionEntryValue[]
    solventRefId?: string
    solventLabel?: string
    grade?: string
    handling?: {
      storageTemperatureC?: number
      stabilityNote?: string
      maxFreezeThawCycles?: number
      lightSensitive?: boolean
    }
  }
  inputRoles: Array<{
    roleId: string
    roleType: string
    required: boolean
    materialRef?: { id: string; label?: string }
    vendorProductRef?: { id: string; label?: string }
    allowedMaterialSpecRefs: Array<{ id: string; label?: string }>
    measureMode?: IngredientMeasureMode
    sourceState?: IngredientSourceState
    stockConcentration?: ConcentrationValue
    targetContribution?: ConcentrationValue
    requiredAmount?: QuantityValue
    molecularWeight?: QuantityValue
    compositionSnapshot?: CompositionEntryValue[]
    quantity?: FlexibleQuantityValue
    constraints: string[]
  }>
  preferredSources?: Array<{
    roleId: string
      vendor?: string
      catalogNumber?: string
      materialRef?: { id: string; label?: string }
      materialSpecRef?: { id: string; label?: string }
      vendorProductRef?: { id: string; label?: string }
    }>
  steps: Array<{
    order: number
    instruction: string
    parameters?: Record<string, unknown>
  }>
  scale?: {
    defaultBatchVolume?: QuantityValue
    supportedBatchVolumes?: QuantityValue[]
  }
  batch?: {
    defaultOutputQuantity?: QuantityValue
    supportedOutputQuantities?: QuantityValue[]
  }
  inventory: {
    availableCount: number
    totalAvailableVolume?: QuantityValue
    recentAliquotIds: string[]
    lastPreparedAt?: string
  }
}

export interface MaterialInventoryItem {
  aliquotId: string
  name: string
  status?: string
  materialSpec: {
    id: string
    name: string
    materialId?: string
  }
  recipe?: {
    id: string
    name: string
  }
  volume?: QuantityValue
  concentration?: ConcentrationValue
  storage?: {
    temperatureC?: number
    location?: string
  }
  lot?: {
    vendor?: string
    catalogNumber?: string
    lotNumber?: string
    expirationDate?: string
  }
  freezeThawCount?: number
  createdAt?: string
  tags: string[]
}

export interface CreateFormulationRequest {
  material?: {
    id?: string
    name?: string
    domain?: string
    molecularWeight?: {
      value: number
      unit: 'g/mol'
    }
    classRefs?: Array<{
      kind: 'record' | 'ontology'
      id: string
      type?: string
      label?: string
      namespace?: string
      uri?: string
    }>
    definition?: string
    synonyms?: string[]
  }
  outputSpec: {
    id?: string
    name: string
    materialRefId?: string
    vendorProductRefId?: string
    formulationKind?: import('../../types/material').FormulationKind
    concentration?: ConcentrationValue
    composition?: CompositionEntryValue[]
    solventRef?: MaterialRefInput
    solventRefId?: string
    grade?: string
    ph?: number
    notes?: string
    handling?: {
      storageTemperatureC?: number
      lightSensitive?: boolean
      maxFreezeThawCycles?: number
      stabilityNote?: string
    }
    tags?: string[]
  }
  recipe: {
    id?: string
    name: string
    inputRoles: RecipeInputRole[]
    steps: Array<{
      order?: number
      instruction: string
      parameters?: Record<string, unknown>
    }>
    preferredSources?: Array<{
      roleId: string
      vendor?: string
      catalogNumber?: string
      materialRefId?: string
      materialSpecRefId?: string
      vendorProductRefId?: string
    }>
    scale?: {
      defaultBatchVolume?: QuantityValue
      supportedBatchVolumes?: QuantityValue[]
    }
    batch?: {
      defaultOutputQuantity?: QuantityValue
      supportedOutputQuantities?: QuantityValue[]
    }
    tags?: string[]
  }
}

export type TemplateLabwareBinding =
  | {
      templateLabwareId: string
      kind: 'plate-snapshot'
      snapshotId: string
    }
  | {
      templateLabwareId: string
      kind: 'protocol-template'
      templateId: string
      outputId?: string
      resolvedSnapshotId?: string
    }

export interface TemplateOutputArtifact {
  outputId: string
  label: string
  kind: 'plate-snapshot'
  sourceLabwareId: string
}

export interface TemplateSearchResult {
  templateId: string
  title: string
  description?: string
  state?: string
  sourceEventGraphId?: string
  version?: string
  experimentTypes: string[]
  deck?: {
    platform?: string
    variant?: string
    placementCount: number
  }
  bindableLabwares: Array<{
    labwareId: string
    name: string
    labwareType: string
  }>
  outputs: TemplateOutputArtifact[]
  materials: string[]
  semanticKeywords: string[]
}

export interface MaterializedTemplate {
  templateId: string
  title: string
  experimentTypes: string[]
  outputs: TemplateOutputArtifact[]
  snapshot: {
    version?: string
    sourceEventGraphId?: string | null
    playbackPosition?: number
    anchorLabwareId?: string
    closure?: { labwareIds?: string[]; eventIds?: string[] }
    experimentTypes?: string[]
    outputArtifacts?: TemplateOutputArtifact[]
    events?: unknown[]
    labwares?: unknown[]
    deck?: {
      platform?: string
      variant?: string
      placements?: Array<{ slotId: string; labwareId?: string; moduleId?: string }>
    }
  }
  appliedBindings: TemplateLabwareBinding[]
}

export interface LibrarySearchResult {
  id: string
  type: string
  label: string
  schemaId: string
  keywords?: string[]
}

export interface ExecuteRecipeResponse {
  success: boolean
  recipeId: string
  recipeName: string
  preparationEventGraphId: string
  materialInstanceId: string
  materialInstanceName: string
  createdAliquotIds: string[]
  createdAliquots: Array<{
    aliquotId: string
    name: string
    materialSpecId: string
    materialSpecName?: string
    volume?: QuantityValue
    status?: string
  }>
  bindings: Array<{
    roleId: string
    aliquotId: string
    aliquotName?: string
  }>
}

export interface MaterialLineageResponse {
  material: Record<string, unknown>
  parent?: { recordId: string; kind: string; title: string }
  children: Array<{ recordId: string; kind: string; title: string }>
  derivation?: {
    recordId: string
    derivationType?: string
    inputs: Array<{ recordId: string; kind: string; title: string }>
    outputs: Array<{ recordId: string; kind: string; title: string }>
  }
}

export type VendorName = 'corning' | 'thermo' | 'sigma' | 'fisher' | 'vwr' | 'cayman' | 'thomas'

export interface VendorSearchResult {
  vendor: VendorName
  name: string
  catalogNumber: string
  productUrl?: string
  description?: string
  grade?: string
  formulation?: string
  declaredConcentration?: ConcentrationValue
  compositionSourceText?: string
}

export interface VendorSearchResponse {
  items: VendorSearchResult[]
  vendors: Array<{
    vendor: VendorName
    success: boolean
    error?: string
  }>
}


export interface ProtocolSourceRequest {
  task?: import('../../types/protocolWorkbench').ProtocolTaskRequest
  method: 'url' | 'upload' | 'existing'
  existingId?: string
  url?: string
  title?: string
  vendor?: string
  query?: string
  fileName?: string
  contentBase64?: string
}
export interface ProtocolSourceCheckpoint {
  authoring?: ProtocolAuthoringState
  recordId: string
  runId: string
  status: 'acquiring' | 'ready' | 'needs-upload' | 'failed'
  sourceId?: string
  selection: Omit<ProtocolSourceRequest, 'contentBase64' | 'task'> & { sha256?: string }
  error?: string
}

export interface GraphLemurPdfSearchResult {
  libraryKey?: string
  id: string
  title: string
  url: string
  vendor?: string
  snippet?: string
  score?: number
  publishedDate?: string
  source: 'exa'
  documentType: 'protocol' | 'application_note' | 'white_paper' | 'manual' | 'other'
  sourcePdf: AiSourcePdfSummary
  sourceProtocolCandidate: AiProtocolCandidateSummary
}

export interface GraphLemurPdfSearchResponse {
  discovery?: { searchQuery: string; purpose: string; planned: boolean; ranked: boolean }
  items: GraphLemurPdfSearchResult[]
  configured: boolean
  query: string
  vendors: Array<{
    vendor: VendorName
    success: boolean
    error?: string
  }>
}

export interface EquipmentExaSearchResult {
  id: string
  title: string
  url: string
  snippet?: string
  score?: number
  manufacturer?: string
  model?: string
  source: 'exa'
}

export interface EquipmentExaSearchResponse {
  configured: boolean
  query: string
  items: EquipmentExaSearchResult[]
}

export interface EquipmentFromExaResponse {
  success: true
  recordId: string
  label: string
  record: RecordEnvelope
}

export type VendorExaCategory = 'catalog' | 'labware' | 'equipment'

export interface VendorExaHit {
  id: string
  title: string
  url: string
  snippet?: string
  score?: number
  category: VendorExaCategory
  source: 'exa'
}

export interface VendorExaSearchResponse {
  configured: boolean
  query: string
  items: VendorExaHit[]
  /**
   * Server-authored typed refusal, present ONLY when `configured` is false
   * (mirror of the server interface): 'not_configured' (no key / disabled)
   * or 'key_rejected' (upstream rejected the credential — 401/403 by status).
   * Type-only mirror; absent on the happy path.
   */
  reason?: 'not_configured' | 'key_rejected'
}

export interface VendorFromExaResponse {
  success: true
  recordId: string
  label: string
  ref: { kind: 'record'; id: string; type: string; label: string }
  record: RecordEnvelope
}

export interface GraphLemurPdfIngestResponse {
  recordWriteError?: string
  sourcePdf: AiSourcePdfSummary
  sourceProtocolCandidate: AiProtocolCandidateSummary
  extraction: {
    requestedUrl: string
    resolvedPdfUrl: string
    resolution: 'direct' | 'landing_page'
    artifactPath: string
    candidatePath?: string
    pageCount: number
    sectionCount: number
    tableCount: number
    diagnostics: Array<{
      code: string
      severity: 'info' | 'warning' | 'error'
      message: string
    }>
  }
  /**
   * Phase 9: when the ingest request supplied a `studyId`, the server
   * additionally persisted the PDF as a study-scoped artifact record.
   * Absent for legacy callers (the cl-appliance chat dock pre-workspace).
   */
  recordedArtifact?: {
    recordId: string
    studyId: string
    extractedTextPageCount: number
  }
}

export interface VendorDocumentExtractionRequest {
  fileName: string
  mediaType: string
  contentBase64?: string
  sourceUrl?: string
  title?: string
  documentKind?: 'product_sheet' | 'formulation_sheet' | 'certificate_of_analysis' | 'safety_data_sheet' | 'label' | 'other'
  note?: string
}

export interface VendorDocumentExtractionResponse {
  success: true
  vendorProductId: string
  document: Record<string, unknown>
  draft?: Record<string, unknown>
}

// Spec-sheet extraction types (mirrors server/src/ingestion/SpecSheetExtractor.ts)
export interface SpecSheetProposal {
  targetField: string
  value: string
  sourceUrl: string
  passage: string
  specId: string
}

export interface SpecSheetFieldOutcome {
  targetField: string
  status: 'extracted' | 'not_present'
  /** Present ONLY when status is 'extracted'. */
  passage?: string
  /** Present ONLY when status is 'not_present'; absent (never undefined) when 'extracted'. */
  reason?: 'empty_document' | 'no_field_match' | 'no_passage'
}

export interface SpecSheetExtractSuccess {
  configured: true
  proposals: SpecSheetProposal[]
  // Mirror of the server key; optional because the client's legacy union and
  // its hand-written mocks predate this field (NoProposals variant: separate item).
  fieldOutcomes?: SpecSheetFieldOutcome[]
}

export interface SpecSheetExtractNotConfigured {
  configured: false
  reason: 'not_configured'
  proposals: SpecSheetProposal[]
}

export interface SpecSheetExtractBlocked {
  configured: true
  proposals: SpecSheetProposal[]
  blocked: {
    url: string
    reason: string
  }
}

export type SpecSheetExtractResult =
  | SpecSheetExtractSuccess
  | SpecSheetExtractNotConfigured
  | SpecSheetExtractBlocked

export interface MolecularWeightResolutionResponse {
  resolved: boolean
  source: 'chebi' | 'pubchem' | 'formula' | 'unresolved'
  molecularWeight?: {
    value: number
    unit: 'g/mol'
  }
  formula?: string
  matchedName?: string
  chebiId?: string
  pubchemCid?: number
}

// === AI Ingestion Analyze Types ===

export interface AnalyzeIngestionFileAnalysis {
  fileType: string
  contentSummary: string
  detectedStructure: string
  tableCount?: number
  rowEstimate?: number
}

export interface AnalyzeIngestionDraftSpec {
  targets: Array<{
    targetSchema: string
    recordKind: string
    idPrefix: string
    fieldMappings: Array<{
      targetField: string
      source: string
      transform?: string
    }>
    defaults?: Record<string, unknown>
  }>
  tableExtraction?: {
    method: string
    columns?: string[]
    headerRow?: number
  }
  matching?: {
    ontologyPreferences?: string[]
    batchSize?: number
  }
}

export interface AnalyzeIngestionResponse {
  success: boolean
  analysis?: AnalyzeIngestionFileAnalysis
  draftSpec?: AnalyzeIngestionDraftSpec
  questions?: string[]
  confidence?: number
  error?: string
}

/**
 * Response from POST /ai/extract-protocol: a structured ProtocolCandidate
 * extracted from an uploaded vendor protocol PDF.
 */
export interface ExtractProtocolResponse {
  /** The structured protocol candidate extracted from the PDF. */
  candidate: Record<string, unknown>
  /** Source metadata about the uploaded file. */
  source: {
    /** Whether the input was treated as a PDF or plain text. */
    inputKind: 'pdf' | 'text'
    /** Original file name from the upload. */
    fileName: string
    /** SHA-256 hash of the uploaded file bytes. */
    sha256: string
  }
  /** Summary of the parsed document structure. */
  document: {
    /** Page count of the source document. */
    pageCount: number
    /** Number of sections detected. */
    sectionCount: number
    /** Number of tables detected. */
    tableCount: number
  }
  /** Path to the persisted candidate artifact (if persisted). */
  candidatePath?: string
}

/**
 * Response from POST /protocol-builder/extract-pdf-text
 */
export interface ExtractPdfFromUrlResponse {
  text: string
  page_count: number
  diagnostics: Array<{ severity: string; code: string; message: string }>
}

/**
 * Extract text from a PDF at a given URL.
 * Calls POST /protocol-builder/extract-pdf-text
 */
export async function extractPdfFromUrl(url: string): Promise<ExtractPdfFromUrlResponse> {
  return request<ExtractPdfFromUrlResponse>('/protocol-builder/extract-pdf-text', {
    method: 'POST',
    body: JSON.stringify({ url }),
  })
}

export function fetchApi(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const url = `${API_BASE}${path}`

  // Only set Content-Type: application/json when there's actually a body —
  // otherwise Fastify rejects the request with "Body cannot be empty when
  // content-type is set to 'application/json'".
  const hasBody = options.body != null
  const baseHeaders: Record<string, string> = hasBody
    ? { 'Content-Type': 'application/json' }
    : {}

  // Local-first identity: forward the selected user so the backend resolves
  // them (and applies their access policies) instead of the fallback admin.
  const currentUserId = getCurrentUserId()
  if (currentUserId) baseHeaders['x-user-id'] = currentUserId
  // A valid login session is the strongest identity signal (provenance + ACLs).
  const sessionToken = getSessionToken()
  if (sessionToken) baseHeaders['x-cl-session'] = sessionToken

  return fetch(url, { ...options, headers: { ...baseHeaders, ...options.headers } })
}

export async function request<T>(path: string, options: RequestInit = {}, read?: (response: Response) => Promise<T>): Promise<T> {
  try {
    const response = await fetchApi(path, options)
    if (!response.ok) {
      throw await ApiError.fromResponse(response)
    }

    return read ? await read(response) : await response.json() as T
  } catch (error) {
    if (ApiError.isApiError(error)) {
      throw error
    }
    if (error instanceof TypeError) {
      throw new NetworkError(`Failed to connect to server (${path}): ${error.message}`)
    }
    throw error
  }
}

// Protocol-IDE session-create payload shared by the JSON + streaming
// endpoints. Hoisted to top-level so the streaming generator return type
// doesn't have to self-reference apiClient (which would be circular).
export type ProtocolIdeSessionCreatePayload = {
  directiveText: string
  source:
    | { sourceKind: 'vendor_document'; vendor: string; title: string; landingUrl: string; pdfUrl?: string; snippet?: string; documentType?: string; sessionIdHint?: string }
    | { sourceKind: 'pasted_url'; url: string }
    | { sourceKind: 'uploaded_pdf'; uploadId: string; fileName: string; mediaType: string; contentBase64: string }
  enableThinking?: boolean
}

export type ProtocolIdeSessionCreateResult =
  | {
      success: true
      sessionId: string
      status: string
      sourceSummary: string
      latestDirectiveText: string
      sourceEvidenceRef: string | null
      graphReviewRef: string | null
      issueCardsRef: null
      importWarning?: string
      projectionWarning?: string
    }
  | { error: string; message: string }

export type ProtocolIdeStreamEvent =
  | { type: 'status'; phase: 'bootstrap' | 'import' | 'compile'; message: string }
  | { type: 'phase_complete'; phase: 'bootstrap' | 'import' | 'compile'; detail?: string }
  | { type: 'warning'; phase: 'bootstrap' | 'import' | 'compile'; message: string }
  | {
      type: 'pipeline_diagnostics'
      outcome: string
      diagnostics: Array<{ pass_id: string; code: string; severity: 'info' | 'warning' | 'error'; message: string }>
    }
  | { type: 'done'; result: ProtocolIdeSessionCreateResult }
  | { type: 'error'; message: string }

export type ProtocolStructureSuggestionKind =
  | 'material'
  | 'equipment'
  | 'step'
  | 'unresolved_reference'
  | 'variant'

export interface ProtocolStructureSuggestion {
  id: string
  kind: ProtocolStructureSuggestionKind
  label: string
  roleId?: string
  description?: string
  sourceText?: string
  confidence?: number
  draft?: Record<string, unknown>
}

export interface ProtocolAuthoringSessionResult {
  success: true
  protocolId: string
  sessionId: string
  status: string
}

export interface ProtocolStructureSuggestionResult {
  success: true
  protocolId: string
  suggestions: ProtocolStructureSuggestion[]
}

export interface ProtocolApplySuggestionResult {
  success: true
  protocolId: string
  applied: { materialRoles: number; equipmentRoles: number; steps: number }
  protocol: Record<string, unknown>
}

export type FoundryReviewStatus =
  | 'unreviewed'
  | 'reviewing'
  | 'queued'
  | 'rejected'
  | 'implemented'
  | 'failed'
  | 'blocked'

export interface FoundryReviewSummary {
  protocolId: string
  variant: string
  status: FoundryReviewStatus
  title?: string
  vendor?: string
  eventCount?: number
  architectVerdict?: string
  patchSpecCount: number
  fixClassification: string
  updatedAt?: string
  lastInnerLoopAt?: string
  artifacts: Record<string, string | string[] | undefined>
}

export const FOUNDRY_REJECTION_REASON_CLASSES = [
  'redundant',
  'out_of_scope',
  'evidence_insufficient',
  'bad_event_graph',
  'other',
] as const

export type FoundryRejectionReasonClass = (typeof FOUNDRY_REJECTION_REASON_CLASSES)[number]

export const FOUNDRY_REJECTION_REASON_LABELS: Record<FoundryRejectionReasonClass, string> = {
  redundant: 'Redundant — already covered by another spec',
  out_of_scope: 'Out of scope for this protocol/variant',
  evidence_insufficient: 'Evidence insufficient — needs more PDF/source context',
  bad_event_graph: 'Bad event graph — compiler needs to be fixed first',
  other: 'Other',
}

/** Corpus-intake review surface (GET/POST /protocol-ide/intake/*). */
export type IntakeScaleLevel = 'manual_tubes' | 'bench_plate_multichannel' | 'robot_deck'

export type IntakeProposalState = 'proposed' | 'needs_prompt' | 'redrafted' | 'accepted' | 'rejected'

export interface IntakeAxisCondition {
  id: string
  label?: string
  [key: string]: unknown
}

export interface IntakeAxis {
  axisId: string
  question: string
  choiceKey?: string
  origin?: string
  /**
   * The protocol section this question is nested inside, when it is one
   * protocol's own question (a handbook asks "which variant of step 1?" in
   * several protocols, so it is asked once that protocol is chosen).
   */
  sectionId?: string
  conditions: IntakeAxisCondition[]
}

export interface IntakeTreeSummary {
  recordId: string
  documentId: string
  status?: string
  generatedAt?: string
  axisCount: number
  scaleLevels: string[]
  proposalCount: number
  sourcePdf?: Record<string, unknown>
}

export interface IntakeTreeDetail extends IntakeTreeSummary {
  axes: IntakeAxis[]
  scaleAxis: { question: string; options: Array<{ level: string; label?: string; [key: string]: unknown }> }
  notes?: string
}

export interface IntakeBranchPathEntry {
  axisId: string
  conditionId: string
  label?: string
}

export interface IntakeProposal {
  /** Specialized source steps for this proposal's answers, derived locally. */
  resolvedCandidate?: IntakeReviewCandidate
  kind: 'subgraph-proposal'
  recordId: string
  documentId: string
  treeRef: { kind: 'record'; id: string; type: 'protocol-decision-tree' }
  branchPath: IntakeBranchPathEntry[]
  scaleLevel: IntakeScaleLevel
  deckProfileRef?: { kind: 'record'; id: string; type: 'execution-scale-profile' }
  activeStepIds?: string[]
  eventGraphRef: { kind: 'record'; id: string; type: 'event-graph' }
  compileStatus?: 'not_run' | 'complete' | 'gap' | 'error'
  /** Why the compile ended as it did (errors + warnings, with the pass). */
  compileDiagnostics?: Array<{ severity: 'error' | 'warning'; code: string; message: string; passId?: string }>
  reviewPrompt?: string
  state: IntakeProposalState
  revision?: number
  generatedAt?: string
  notes?: string
  [key: string]: unknown
}

export interface IntakeTreeDetailResponse {
  tree: IntakeTreeDetail
  proposals: IntakeProposal[]
}

/** One step of the vendor candidate — the id the tree's conditions gate. */
export interface IntakeReviewStep {
  stepId: string
  ordinal: number
  label: string
  description: string
  /** Axis ids whose conditions gate this step (empty = always runs). */
  gatedByAxisIds: string[]
  gatedByQuestions: string[]
  branches: string[]
  provenancePages: number[]
  provenanceSectionId?: string
}

/** The extraction the questions gate — the body the reviewer edits. */
export interface IntakeReviewCandidate {
  documentId: string
  title: string
  steps: IntakeReviewStep[]
  roles: { materials: string[]; labware: string[]; equipment: string[] }
}

/**
 * The review read model for one vendor-PDF ARTIFACT: the artifact, the tree
 * derived from that same document (joined by content hash / stored file name),
 * the candidate whose steps the tree gates, and every proposal under it.
 * `matchVia` says which join rule matched.
 */
export interface IntakeReviewDetailResponse extends IntakeTreeDetailResponse {
  matchVia: 'sha256' | 'stored_path_basename'
  artifact: {
    recordId: string
    title: string | null
    storedPath: string | null
    sha256: string | null
  }
  /** null when the extraction was never persisted for this document. */
  candidate: IntakeReviewCandidate | null
  /**
   * Handbook support: one PDF's bytes can back MANY trees (the intake section
   * split derives one tree per protocol section). `trees` covers every match
   * in recordId order; the singular `tree`/`candidate`/`proposals` fields
   * (from IntakeTreeDetailResponse + candidate) mirror trees[0] for compat.
   * `count > 1` means the reviewer must choose which protocol to review.
   */
  count?: number
  trees?: Array<{
    tree: IntakeTreeDetail
    candidate: IntakeReviewCandidate | null
    proposals: IntakeProposal[]
  }>
}

/** The join found no tree for this artifact — a gap, with what it did see. */
export interface IntakeReviewGap {
  error: 'TREE_NOT_DERIVED'
  message: string
  artifactId: string
  treeCandidates: string[]
}

export interface FoundryReviewContext {
  kind: 'protocol-foundry-review-context'
  protocolId: string
  variant: string
  generatedAt: string
  status: FoundryReviewStatus
  semanticContract: Record<string, string>
  source: {
    title?: string
    vendor?: string
    pdf?: string
    procurement?: unknown
    extractedText?: string
    extractedTextPath?: string
    pageImages: string[]
  }
  artifacts: {
    segment?: unknown
    materialContext?: unknown
    compiler?: unknown
    eventGraph?: unknown
    executionScale?: unknown
    browserReview?: unknown
    architectVerdict?: unknown
    patchSpecs: unknown[]
    adoptionDecision?: unknown
    humanReview?: unknown
  }
  artifactRefs: Record<string, string | string[] | undefined>
  semantic: {
    eventSemanticKeys: string[]
    graphAnchors: string[]
    materialLayerDecisions: string[]
    ontologyRefs: string[]
    ontologyBackfillNeeds: string[]
    fixClassification: string
  }
  knowledgeLayer: {
    contextRefs: unknown[]
    claimRefs: unknown[]
    assertionRefs: unknown[]
    evidenceRefs: unknown[]
    paths?: Record<string, string>
  }
}

export interface FoundryChatMessage {
  role: 'user' | 'assistant'
  content: string
  at?: string
}

export type FoundryReviewChatEvent =
  | { type: 'status'; message: string }
  | { type: 'text_delta'; delta: string }
  | {
      type: 'done'
      result: {
        success: true
        events: unknown[]
        notes: unknown[]
        clarificationNeeded?: string
      }
    }
  | { type: 'error'; message: string }

export interface FoundryInnerLoopDiffEntry {
  key: string
  eventId?: string
  semanticKey?: string
  eventType?: string
  before?: unknown
  after?: unknown
}

export interface FoundryInnerLoopTrace {
  kind: 'protocol-foundry-review-inner-loop-trace'
  id: string
  protocolId: string
  variant: string
  generatedAt: string
  prompt: string
  draftSpec: {
    id: string
    draftPath: string
    title: string
    fixClass: string
  }
  coder?: {
    status: string
    message?: string
    touchedFiles?: string[]
    resultPath?: string
  }
  recompile?: {
    outcome: string
    eventCount?: number
    eventGraphPath?: string
    beforeEventGraphPath?: string
  }
  diff?: {
    added: FoundryInnerLoopDiffEntry[]
    removed: FoundryInnerLoopDiffEntry[]
    changed: FoundryInnerLoopDiffEntry[]
  }
  durationMs?: number
  status: 'completed' | 'failed'
  criticInvoked?: boolean
  promotedAt?: string
  error?: string
}

export type FoundryInnerLoopEvent =
  | {
      type: 'status'
      stage: 'snapshotting' | 'synthesizing' | 'applying' | 'recompiling' | 'diffing'
      message?: string
    }
  | { type: 'done'; trace: FoundryInnerLoopTrace; tracePath: string }
  | { type: 'error'; message: string }

export interface FoundryOperationalStatus {
  kind: 'protocol-foundry-operational-status'
  generated_at: string
  artifactRoot: string
  protocolCount: number
  variantCount: number
  loop: {
    metadataPath: string
    running: boolean
    status: 'running' | 'completed' | 'failed' | 'stopped' | 'missing' | 'stale'
    pid?: number
    startedAt?: string
    updatedAt?: string
    completedAt?: string
    logPath?: string
    command?: string
    error?: string
  }
  counts: {
    collected: number
    extractedText: number
    compiled: number
    architectReviewed: number
    awaitingHumanReview: number
    reviewing: number
    queued: number
    patching: number
    implemented: number
    rejected: number
    failed: number
  }
  latestErrors: Array<{
    protocolId: string
    variant: string
    category: string
    message: string
    artifact?: string
  }>
  nextTasks: Array<{ protocolId: string; variant: string; stage: string }>
}

export interface FoundryManifestIndex {
  kind: 'protocol-foundry-manifest-index'
  generated_at: string
  artifactRoot: string
  protocolCount: number
  variantCount: number
  manifests: Array<{
    protocolId: string
    variant: string
    status: string
    path: string
    missingArtifactCount: number
    humanReviewStatus: string
  }>
}

/**
 * API client methods for kernel endpoints.
 */
// ---- Identity / groups / sharing ----
export interface UserSummary {
  recordId: string
  username?: string
  displayName?: string
  status?: string
  email?: string
  notes?: string
}

export interface GroupSummary {
  recordId: string
  name?: string
  displayName?: string
  status?: string
  memberUserIds: string[]
  memberGroupIds: string[]
}

export interface MeResponse {
  userId: string | null
  isSystem: boolean
  user: UserSummary | null
  groups: Array<{ recordId: string; name?: string; displayName?: string }>
  reason?: string
}

export type AccessRole = 'owner' | 'admin' | 'editor' | 'operator' | 'qa' | 'viewer'
export type Visibility = 'private' | 'shared' | 'public'

export interface AccessGrant {
  principalType: 'user' | 'group' | 'project'
  principalId: string
  role: AccessRole
}

export interface AccessPolicyShape {
  recordId: string
  visibility: Visibility
  ownerUserId: string
  grants: AccessGrant[]
}

export interface AccessPolicyResponse {
  inCatalog?: boolean
  requiredReaders?: Array<{principal:string;project:string}>
  recordId: string
  kind: string | null
  isPolicyRoot: boolean
  canAdmin: boolean
  canWrite: boolean
  direct: AccessPolicyShape | null
  effective: AccessPolicyShape | null
  inherited: boolean
}

// ---- Role-binding proposals (read-only projection; GET /runs/:id/role-binding-proposals) ----

export interface BindingCandidate {
  recordId: string
  recordKind: string
  label: string
  lotNumber?: string
}

export interface RoleProposal {
  roleId: string
  roleKind: 'labware' | 'material'
  state: 'proposed' | 'ambiguous' | 'unbound' | 'bound'
  candidates: BindingCandidate[]
  bound?: BindingCandidate
  reason?: string
}

/** `clarificationRequests` is an OPTIONAL add-on: absent until that leg publishes cards.
 *  Wire shape: a TOP-LEVEL sibling of `protocols` (server spreads it onto the
 *  { protocols: [...] } projection), never nested per protocol. */
export interface RoleBindingProposalsResponse {
  protocols: Array<{
    protocolId: string
    roles: RoleProposal[]
    protocolNotFound?: boolean
    reason?: string
  }>
  clarificationRequests?: Array<{ roleId?: string; prompt?: string }>
}

export type NativeDraftCompileResponse = {
    draftId: string
    revision: number
    reviewHash: string
    canAccept: boolean
    diagnostics: Array<{ code?: string; severity?: string; outcome?: string; message: string }>
    /** The compiled composition result. Adapter-shaped: workstate/analysis
     * carry sessionDocument/summary/resolvedTerms; QMS7-7's 'record-drafting'
     * additionally carries `recordFields` (the server-built ui-v1 field list);
     * MATRES-CHAIN's 'chain' additionally carries `card` (the server-built
     * review card document). The transport stays adapter-blind — it forwards
     * whatever the server compiled, it does not interpret it. */
    result?: { [key:string]:unknown; sessionDocument?: unknown; summary?: string; resolvedTerms?: unknown; recordFields?: unknown; card?: unknown }
  }

export type NativeDraftAcceptResponse = {
    reportId?: string
    reportRef?: import("../../../../server/src/analysis/GcDecisionTypes").DecisionPin
    decisionHash?: string
    evidenceHash?: string

    runExecutionSaved?:boolean
    attemptId?:string
    publicationIntent?:Record<string,unknown>
    protocolMethodSaved?: boolean
    operation?: string
    runId?: string
    graphId?: string
    localProtocolId?: string
    localProtocolRevisionRef?: {id:string}
    agentTaskView?: import('../../types/agentTask').AgentTaskView
    sessionDocument?: unknown
    preserveTabs?: boolean
    summary?: string
    resolvedTerms?: unknown
    /** Receiving-shaped accepted plan (adapters.ts stage → compiled.result): the
     * receipt record id and the material-instance record id the server wrote.
     * Absent-or-value — never a present-but-undefined slot. */
    recordId?: string
    instanceRecordId?: string
    materialId?: string
    materialSpecId?: string
    recipeId?: string
    derivationId?: string
    /** GC review: the measurement + acquisition + working method the accepted
     *  attachment minted. Present-or-absent, never present-but-undefined. */
    measurementId?: string
    packageId?: string
    methodId?: string
  }

export interface WorkspaceContextAccessCapabilities {
  read: boolean
  edit: boolean
  operate: boolean
  'quality-review': boolean
  admin: boolean
}

export interface WorkspaceContextAccessResponse {
  recordId: string
  kind: string | null
  viewer: { userId: string | null; context: 'user' | 'system' }
  capabilities: WorkspaceContextAccessCapabilities
  grants: Array<{ principalType: 'user' | 'group' | 'project'; principalId: string; role: string }>
  inherited: boolean
}

/** The server's parent-scope answer for the workspace strip (GET
 *  /workspace-context/parent). denied/unknown carry NO studyId/title — the
 *  server never names a parent the viewer may not see. */
export interface WorkspaceContextParentResponse {
  recordId: string
  parent: {
    relationship: 'authorized' | 'denied' | 'unknown'
    studyId?: string
    title?: string
  } | null
}

export const apiClient = {
  // ---- Identity / groups / sharing ----
  async getMe(): Promise<MeResponse> {
    return request<MeResponse>('/me')
  },

  /**
   * Workspace-context Access panel: the narrow self-only, target-scoped
   * capability read. Every capability is a real server-side AuthorizationService
   * decision for the CURRENT viewer — never the org aggregate.
   */
  async getWorkspaceContextAccess(recordId: string): Promise<WorkspaceContextAccessResponse> {
    return request<WorkspaceContextAccessResponse>(
      `/workspace-context/access?recordId=${encodeURIComponent(recordId)}`,
    )
  },

  /**
   * Workspace strip's parent question: which project owns this target and may
   * the CURRENT viewer see it. The relationship is a server decision — the
   * strip never infers a parent from visit history.
   */
  async getWorkspaceContextParent(recordId: string): Promise<WorkspaceContextParentResponse> {
    return request<WorkspaceContextParentResponse>(
      `/workspace-context/parent?recordId=${encodeURIComponent(recordId)}`,
    )
  },

  async listUsers(): Promise<UserSummary[]> {
    const response = await request<{ users: UserSummary[] }>('/users')
    return response.users
  },

  async createUser(body: { displayName: string; username?: string; email: string; password: string }): Promise<UserSummary> {
    return request<UserSummary>('/users', { method: 'POST', body: JSON.stringify(body) })
  },

  async login(username: string, password: string): Promise<{ token: string; userId: string }> {
    const res = await request<{ token: string; userId: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    })
    setSessionToken(res.token)
    return res
  },

  async logout(): Promise<void> {
    const token = getSessionToken()
    if (token) {
      try { await request('/auth/logout', { method: 'POST' }) } catch { /* best-effort */ }
    }
    setSessionToken(null)
  },

  async setPassword(password: string): Promise<{ success: boolean; userId?: string }> {
    return request<{ success: boolean; userId?: string }>('/auth/set-password', {
      method: 'POST',
      body: JSON.stringify({ password }),
    })
  },

  /**
   * Self-edit the current user's profile (PATCH /api/me). The server resolves
   * the user from the request, so only the active user can be edited here.
   */
  async updateMe(body: {
    displayName?: string
    username?: string
    email?: string
    notes?: string
  }): Promise<UserSummary> {
    return request<UserSummary>('/me', { method: 'PATCH', body: JSON.stringify(body) })
  },

  async getAccessPolicy(recordId: string): Promise<AccessPolicyResponse> {
    return request<AccessPolicyResponse>(`/records/${encodeURIComponent(recordId)}/access-policy`)
  },

  async putAccessPolicy(
    recordId: string,
    body: { visibility: Visibility; grants: AccessGrant[] },
  ): Promise<AccessPolicyShape> {
    return request<AccessPolicyShape>(`/records/${encodeURIComponent(recordId)}/access-policy`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  },

  async listGroups(): Promise<GroupSummary[]> {
    const response = await request<{ groups: GroupSummary[] }>('/groups')
    return response.groups
  },

  async createGroup(body: { name: string; displayName: string }): Promise<GroupSummary> {
    return request<GroupSummary>('/groups', { method: 'POST', body: JSON.stringify(body) })
  },

  async addGroupMember(
    groupId: string,
    member: { principalType: 'user' | 'group'; principalId: string },
  ): Promise<GroupSummary> {
    return request<GroupSummary>(`/groups/${encodeURIComponent(groupId)}/members`, {
      method: 'POST',
      body: JSON.stringify(member),
    })
  },

  async removeGroupMember(groupId: string, principalId: string): Promise<GroupSummary> {
    return request<GroupSummary>(
      `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(principalId)}`,
      { method: 'DELETE' },
    )
  },

  /**
   * Get all available schemas.
   */
  async getSchemas(): Promise<SchemaInfo[]> {
    const response = await request<SchemasResponse>('/schemas')
    return response.schemas
  },

  /**
   * Get a specific schema by ID.
   */
  async getSchema(schemaId: string): Promise<SchemaInfo> {
    return request<SchemaInfo>(`/schemas/${encodeURIComponent(schemaId)}`)
  },

  /**
   * Get UI spec for a schema. Returns null if no spec exists.
   */
  async getUiSpec(schemaId: string): Promise<UISpec | null> {
    try {
      const response = await request<UISpecResponse>(`/ui/schema/${encodeURIComponent(schemaId)}`)
      return response.spec
    } catch (error) {
      if (ApiError.isApiError(error) && error.status === 404) {
        return null
      }
      throw error
    }
  },

  /** @deprecated Use getUiSpec instead */
  async getUiHints(schemaId: string): Promise<UISpec | null> {
    return this.getUiSpec(schemaId)
  },

  /**
   * Get a record with its UI spec and schema in a single call.
   */
  async getRecordWithUI(recordId: string): Promise<RecordWithUIResponse> {
    return request<RecordWithUIResponse>(`/ui/record/${encodeURIComponent(recordId)}`)
  },

  /**
   * Get records, optionally filtered by schema.
   */
  async getRecords(schemaId?: string): Promise<RecordEnvelope[]> {
    const params = schemaId ? `?schemaId=${encodeURIComponent(schemaId)}` : ''
    const response = await request<RecordsResponse>(`/records${params}`)
    return response.records
  },

  /**
   * List records filtered by kind (type).
   * Calls GET /records?kind=<kind>&limit=<limit>&offset=<offset>
   */
  async listRecordsByKind(
    kind: string,
    limit: number = 50,
    offset: number = 0,
    links?: { studyId?: string; experimentId?: string; runId?: string }
  ): Promise<{ records: RecordEnvelope[]; total: number }> {
    const params = new URLSearchParams({
      kind,
      limit: String(limit),
      offset: String(offset),
    })
    if (links?.studyId) params.set('studyId', links.studyId)
    if (links?.experimentId) params.set('experimentId', links.experimentId)
    if (links?.runId) params.set('runId', links.runId)
    const response = await request<RecordsResponse>(`/records?${params.toString()}`)
    return {
      records: response.records,
      total: response.total ?? response.records.length,
    }
  },

  /**
   * Display name of a labware definition bound by its id — resolved from the
   * labware-definition RECORD STORE (the single authority for a
   * registry-bound definition; the static LABWARE_DEFINITIONS map does not
   * carry registry ids like generic/96_well_plate@v1, and a stored definition
   * name is never invented client-side). An UNRESOLVABLE id resolves to the
   * id itself — the caller shows the id verbatim, never a fabricated label
   * (gate r17 D2 residual / L2-P1-RETURN-LEG-1 u4 AC4).
   */
  async getLabwareDefinitionDisplay(definitionId: string): Promise<string> {
    const { records } = await this.listRecordsByKind('labware-definition', 200)
    const found = records.find((record) => {
      const payload = record.payload as Record<string, unknown> | undefined
      return payload?.id === definitionId
    })
    const displayName = found ? found.payload.display_name : undefined
    return typeof displayName === 'string' && displayName.length > 0 ? displayName : definitionId
  },

  /**
   * Find an existing vendor-product record matching vendor + catalog number.
   * Vendor comparison is case-insensitive and trimmed; catalog number must
   * match exactly after trimming. Used to keep the vendor-product write
   * idempotent per (vendor, catalog_number) instead of minting a new id.
   */
  async findVendorProductByCatalog(
    vendor: string,
    catalogNumber: string
  ): Promise<RecordEnvelope | null> {
    const targetVendor = vendor.trim().toLowerCase()
    const targetCatalog = catalogNumber.trim()
    if (!targetVendor || !targetCatalog) return null
    const { records } = await this.listRecordsByKind('vendor-product', 200)
    return records.find((record) => {
      const payload = record.payload as Record<string, unknown> | undefined
      const recordVendor = typeof payload?.vendor === 'string' ? payload.vendor.trim().toLowerCase() : ''
      const recordCatalog = typeof payload?.catalog_number === 'string' ? payload.catalog_number.trim() : ''
      return recordVendor === targetVendor && recordCatalog === targetCatalog
    }) ?? null
  },

  /**
   * List claim records with optional status filtering.
   * Calls GET /claims with optional status, limit, offset query params.
   */
  async listClaims(options?: {
    status?: 'active' | 'retracted'
    limit?: number
    offset?: number
  }): Promise<{ claims: RecordEnvelope[]; total: number }> {
    const params = new URLSearchParams()
    if (options?.status) params.set('status', options.status)
    if (options?.limit !== undefined) params.set('limit', String(options.limit))
    if (options?.offset !== undefined) params.set('offset', String(options.offset))
    const qs = params.toString()
    const path = qs ? `/claims?${qs}` : '/claims'
    const response = await request<{ claims: RecordEnvelope[]; total: number }>(path)
    return {
      claims: response.claims,
      total: response.total ?? response.claims.length,
    }
  },

  /**
   * Search for projects (studies) by full-text query.
   * Calls POST /api/search/projects with { q, limit }.
   * Returns studies grouped by search hits with hierarchical match paths.
   */
  async searchProjects(q: string, limit?: number): Promise<SearchProjectsResponse> {
    return request<SearchProjectsResponse>('/search/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, limit }),
    })
  },

  /**
   * List all runs across all studies (non-hierarchical).
   * Calls GET /runs with optional filters (studyId, experimentId, status, limit, offset).
   * Runs are sorted by updatedAt descending.
   */
  async listRuns(params: ListRunsParams = {}): Promise<RunsListResponse> {
    const searchParams = new URLSearchParams()
    if (params.studyId) searchParams.set('studyId', params.studyId)
    if (params.experimentId) searchParams.set('experimentId', params.experimentId)
    if (params.status) searchParams.set('status', params.status)
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit))
    if (params.offset !== undefined) searchParams.set('offset', String(params.offset))
    const qs = searchParams.toString()
    const url = qs ? `/runs?${qs}` : '/runs'
    return request<RunsListResponse>(url)
  },

  /**
   * List typed relationships between first-class objects.
   * Calls GET /relationships with optional filters.
   */
  async listRelationships(filters: {
    sourceId?: string
    sourceType?: string
    targetId?: string
    targetType?: string
    verb?: string
  } = {}): Promise<{ relationships: unknown[]; total: number }> {
    const params = new URLSearchParams()
    if (filters.sourceId) params.set('sourceId', filters.sourceId)
    if (filters.sourceType) params.set('sourceType', filters.sourceType)
    if (filters.targetId) params.set('targetId', filters.targetId)
    if (filters.targetType) params.set('targetType', filters.targetType)
    if (filters.verb) params.set('verb', filters.verb)
    return request(`/relationships?${params.toString()}`)
  },

  /**
   * Get all UI specs.
   * Calls GET /ui/specs and returns the array of specs.
   */
  async getAllUiSpecs(): Promise<Array<{ schemaId: string; spec: UISpec }>> {
    const response = await request<{ specs: Array<{ schemaId: string; spec: UISpec }> }>('/ui/specs')
    return response.specs
  },

  /**
   * Get an editor projection for a record.
   * Calls GET /ui/record/:recordId/editor and returns the typed projection
   * with blocks, slots, and diagnostics for TapTab consumption.
   */
  async getRecordEditorProjection(recordId: string): Promise<EditorProjectionResponse> {
    return request<EditorProjectionResponse>(`/ui/record/${encodeURIComponent(recordId)}/editor`)
  },

  /**
   * Get a draft editor projection for create mode.
   * Calls POST /ui/schema/:schemaId/editor-draft and returns the typed projection
   * with blocks, slots, and diagnostics for TapTab consumption.
   * Uses an empty payload as the draft base.
   */
  async getEditorDraftProjection(schemaId: string): Promise<EditorProjectionResponse> {
    return request<EditorProjectionResponse>(`/ui/schema/${encodeURIComponent(schemaId)}/editor-draft`, {
      method: 'POST',
    })
  },

  /**
   * Get typed suggestions for an editor slot.
   * Calls POST /ui/record/:recordId/editor/suggestions with slotId, query, and limit.
   * Returns ranked suggestion items with provenance from the slot's declared providers.
   */
  async getRecordEditorSlotSuggestions(
    recordId: string,
    slotId: string,
    query?: string,
    limit?: number
  ): Promise<{
    recordId: string
    slotId: string
    items: Array<{
      source: string
      label: string
      value?: string
      payload?: Record<string, unknown>
      subtitle?: string
      url?: string
      recordId?: string
      metadata?: Record<string, unknown>
    }>
    providerStatus: Array<{
      provider: string
      success: boolean
      error?: string
    }>
  }> {
    return request(`/ui/record/${encodeURIComponent(recordId)}/editor/suggestions`, {
      method: 'POST',
      body: JSON.stringify({ slotId, query, limit }),
    })
  },

  /**
   * Read current project connections independently of inquiry history.
   */
  async inquiryLinks(id: string, expectedSha: string) {
    return request<{
      records: Array<{ id: string; kind: string; sha?: string; title: string; retracted: boolean }>
      links: Array<{ from: string; verb: string; to: string; via: string[] }>
      sharedOrigins: string[]
      warnings: string[]
    }>(`/records/${encodeURIComponent(id)}/inquiry`, {
      method: 'POST', body: JSON.stringify({ action: 'links', expectedSha }),
    })
  },

  async inquiryOutcomes(id: string, expectedSha: string, intentId: string, artifactId: string) {
    type Pins = NonNullable<import('../../knowledge/inquiry/history').Entry['outcome']>
    return request<{ results: Array<{ pins: Pins; titles: string[] }> }>(`/records/${encodeURIComponent(id)}/inquiry`, {
      method: 'POST', body: JSON.stringify({ action: 'outcomes', expectedSha, intentId, artifactId }),
    })
  },

  async reviewDesign(scope: DesignScope, query: string, suggest: boolean) {
    return request<DesignCatalog>(`/records/${encodeURIComponent(scope.studyId)}/inquiry`, {
      method: 'POST', body: JSON.stringify({ action: 'design', ...scope, query, suggest }),
    })
  },

  async saveDesign(scope: DesignScope, recordId: string, draft: DesignDraft, suggestionId?: string) {
    return request<WriteResponse>('/records', {
      method: 'POST',
      body: JSON.stringify({
        schemaId: 'https://computable-lab.com/schema/computable-lab/local-protocol.schema.yaml',
        payload: { kind: 'local-protocol', recordId },
        protocolDesign: { ...scope, draft, suggestionId },
      }),
    })
  },

  async inquiryExperiments(id: string, expectedSha: string, entryId: string) {
    const result = await request<{ experiments: Array<{ id: string; title: string; state?: string }> }>(
      `/records/${encodeURIComponent(id)}/inquiry`, {
        method: 'POST', body: JSON.stringify({ action: 'experiments', expectedSha, entryId }),
      })
    return result.experiments
  },

  async askInquiry(id: string, expectedSha: string, questionId: string, through: string, prompt: string, focus: 'changes' | 'all') {
    return request<{ citations: string[]; cautions: string[] }>(`/records/${encodeURIComponent(id)}/inquiry`, {
      method: 'POST', body: JSON.stringify({ action: 'ask', expectedSha, questionId, through, prompt, focus }),
    })
  },

  async proposeInquiry(id: string, expectedSha: string, questionId: string, target: { reviseId: string } | { gapId: string } | { observationId: string; hypothesisId: string },
    prompt: string, previous: Array<{ prompt: string; citations: string[] }>, signal: AbortSignal) {
    return request<import('../../knowledge/inquiry/history').Proposal>(`/records/${encodeURIComponent(id)}/inquiry`, {
      method: 'POST', signal,
      body: JSON.stringify({ action: 'propose', expectedSha, questionId, ...target, through: '', prompt, previous }),
    })
  },

  async discussInquiry(id: string, expectedSha: string, questionId: string, through: string,
    prompt: string, previous: Array<{ prompt: string; citations: string[] }>, signal: AbortSignal) {
    return request<{ invalidAnswer?: boolean; points?: Array<{ text: string; citations: string[] }>; citations: string[]; cautions: string[] }>(
      `/records/${encodeURIComponent(id)}/inquiry`, {
        method: 'POST', signal,
        body: JSON.stringify({ action: 'ask', discussion: true, expectedSha, questionId, through, prompt, previous }),
      })
  },

  async getRecord(recordId: string): Promise<RecordEnvelope> {
    const response = await request<RecordResponse>(`/records/${encodeURIComponent(recordId)}`)
    return response.record
  },

  /**
   * Biological Types & Culture Systems declarative measure registry (Phase B).
   * Served from schema/registry/biological-types/biological-types.yaml — the
   * single source of "what do I ask for this organism?"
   */
  async getBiologicalTypesRegistry(): Promise<{ registry: import('../bioTypes').BiologicalTypesRegistry }> {
    return request(`/biological-types`)
  },

  /** GET /api/lab-profile — declarative lab identity ("THIS lab"). */
  async getLabProfile(): Promise<{ profile: LabProfile }> {
    return request(`/lab-profile`)
  },

  /** GET /api/surfaces — declarative work-surface registry ("where am I"). */
  async getSurfaces(): Promise<{ surfaces: SurfaceSpec[] }> {
    return request(`/surfaces`)
  },

  /** GET /api/session — the persisted workspace session for the request user. */
  async getSession(): Promise<{ session: WorkspaceSessionPayload }> {
    return request(`/session`)
  },

  /** PUT /api/session — upsert the workspace session (last writer wins). */
  async putSession(session: {
    tabs: unknown[]
    activeTabId: string | null
    route?: string
  }, options: {keepalive?: boolean} = {}): Promise<{ session: WorkspaceSessionPayload }> {
    return request(`/session`, {
      method: 'PUT',
      body: JSON.stringify(session),
      ...options,
    })
  },

  /**
   * PB-CH-4 — compile a tier-2 workstate proposal (THE trust boundary for the
   * chat card). The client relays the model's INTENT here; the server's Ajv +
   * spine + registry resolution decides `canAccept`. A blocked compile returns
   * canAccept:false + diagnostics — never an actionable card. With draftId +
   * revision it bumps the pending draft (the revise path). The actor rides the
   * existing x-user-id header plumbing (request()); the drafts routes resolve it.
   */
  async compileWorkstateDraft(req: {
    taskOwner?: {conversationId:string;taskId:string}|undefined
    /** Registered draft adapters (config/drafting/adapters.yaml). PB-CH-5
     * widens this to the registered set — 'analysis' is the second compiled
     * composition target on the SAME seam; the endpoint is adapter-blind.
     * QMS7-7 (OQ-1 ruling A) adds 'record-drafting' — the third registered
     * adapter on the SAME seam; this transport stays adapter-blind.
     * MATRES-CHAIN (OQ-3(a)) adds 'chain' — the fourth registered adapter on
     * the SAME adapter-blind seam. MATRES-RECV adds 'receiving' — the fifth
     * registered adapter (config/drafting/adapters.yaml); the stale side was
     * this closed union, not the server registration. */
    adapter: 'workstate' | 'analysis' | 'record-drafting' | 'chain' | 'receiving' | 'formulation-preparation' | 'protocol-workbench' | 'protocol-publication' | 'protocol-instantiation' | 'run-execution' | 'gc-review'
    intent: Record<string, unknown>
    draftId?: string
    revision?: number
    /** FAME-3 W6 (OQ-4 OPT-A step 7): the edit-record arm's target record.
     * The record-drafting envelope itself is additionalProperties:false and
     * carries NO target (the trust boundary is Ajv + the server's guard); the
     * target rides the compile REQUEST BODY as body.target (FormDraftService),
     * forwarded verbatim by the flow. Absent on the create arm and on every
     * non-edit adapter (conditional-spread — never an undefined slot). */
    target?: { recordId: string }
  }): Promise<NativeDraftCompileResponse> {
    return request(`/drafts/compile`, {
      method: 'POST',
      body: JSON.stringify(req),
    })
  },

  /**
   * PB-CH-4 — accept a compiled draft. Sends ONLY {draftId, revision,
   * reviewHash}: the server returns the STORED compiled result (the flat
   * {sessionDocument, summary, resolvedTerms} body) — the client can never
   * resubmit a document. NO AI call is involved at accept time, ever.
   */
  async acceptWorkstateDraft(body: {
    draftId: string
    revision: number
    reviewHash: string
  }): Promise<NativeDraftAcceptResponse> {
    return request(`/drafts/accept`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /** GET /api/storage/devices — external storage devices (S3/NAS/USB). */
  async listStorageDevices(): Promise<{
    devices: Array<{ id: string; label: string; kind: string; default: boolean }>;
  }> {
    return request(`/storage/devices`)
  },

  /** GET /api/storage/devices/:id/browse — browse a device path (metadata only). */
  async browseStorage(
    deviceId: string,
    path: string,
  ): Promise<{
    success: boolean;
    deviceId: string;
    path: string;
    entries: Array<{
      name: string;
      path: string;
      isDirectory: boolean;
      sizeBytes?: number;
      modifiedAt?: string;
    }>;
  }> {
    return request(
      `/storage/devices/${encodeURIComponent(deviceId)}/browse?path=${encodeURIComponent(path)}`,
    )
  },

  /** GET /api/gc/trace — read-only FID1A.CH trace decode + peak-preserving downsample. */
  async getGcTrace(
    deviceId: string,
    directoryKey: string,
    maxPoints = 4000,
  ): Promise<{
    success: boolean;
    format?: string;
    nPoints: number;
    returnedPoints: number;
    t0Min: number;
    tEndMin: number;
    dtMin?: number;
    axisUnits: string;
    signalUnits: string;
    yMinPa: number;
    yMaxPa: number;
    timeMin: number[];
    signalPa: number[];
    sampleMeta?: Record<string, unknown> | null;
  }> {
    return request(
      `/gc/trace?deviceId=${encodeURIComponent(deviceId)}&directoryKey=${encodeURIComponent(directoryKey)}&maxPoints=${encodeURIComponent(String(maxPoints))}`,
    )
  },

  /** POST /api/gc/preview-integration — ephemeral in-memory peak integration preview (no writes). */
  async previewGcIntegration(input: {
    deviceId: string;
    directoryKey: string;
    areaRejectPaS?: number;
    areaRejectPaMin?: number;
    heightRejectPa?: number;
    baselineCorrection?: string;
    baselineWindowS?: number;
    peakWidthS?: number;
    slopeSensitivity?: number;
    solventExclusions?: Array<{ startMin: number; endMin: number }>;
    manualSplits?: Array<{ atMin: number }>;
    timedEvents?: Array<{
      atMin: number;
      integration: 'on' | 'off';
      slopeSensitivity?: number;
      peakWidthS?: number;
      areaRejectPaMin?: number;
      heightRejectPa?: number;
    }>;
  }): Promise<{
    success: boolean;
    peaks: Array<{
      peak: number;
      rtMin: number;
      startMin: number | null;
      endMin: number | null;
      heightPa: number | null;
      areaPaMin: number | null;
      areaPaS: number | null;
      areaPercent: number | null;
      widthMin: number | null;
      symmetry: number | null;
      saturated: boolean;
      flags: string[];
    }>;
    summary: {
      peakCount: number;
      totalAreaPaMin: number;
      totalAreaPaS: number;
    };
    effectiveParams: {
      areaRejectPaS: number;
      areaRejectPaMin: number;
      heightRejectPa: number;
      baselineWindowS: number;
      peakWidthS: number;
      slopeSensitivity: number;
      solventExclusions: Array<{ startMin: number; endMin: number }>;
    };
    /**
     * Why the detector found what it found. The declared prominence floor
     * scales with the TALLEST peak in the analysed window, so one large peak
     * left inside the window raises the floor for every smaller peak beside
     * it. These numbers make that reviewable instead of a silent omission.
     */
    diagnostics?: {
      prominenceFloorPa: number;
      floors: Array<{ startMin: number; endMin: number; floorPa: number; segmentMaxPa: number }>;
      suppressedCandidates: Array<{ rtMin: number; heightPa: number }>;
      suppressedCount: number;
      skippedInExcludedWindow: number;
      truncatedAtExclusionBoundary: number;
      /** Residual level and local noise per time band: a rising median with a
       *  small MAD is DRIFT, not peaks. */
      drift?: Array<{ startMin: number; endMin: number; medianResidualPa: number; noisePa: number }>;
    };
  }> {
    return request('/gc/preview-integration', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  },

  /**
   * D3 — record a verification read as an EVIDENCE bundle supporting/refuting
   * the seed-count estimate. Content-addressed + idempotent server-side.
   */
  async createVerifyPlatingEvidence(descriptor: {
    eventId: string
    materialLabel: string
    biologicalTypeRef?: { kind: 'record'; id: string; type: string; label?: string }
    count: number
    measuredBy: string
    readModality: string
    wells: string[]
  }): Promise<{ assertionId: string; evidenceId: string; created: boolean }> {
    return request('/biological-types/verify-plating', {
      method: 'POST',
      body: JSON.stringify(descriptor),
    })
  },

  /**
   * Create a new record.
   * Payload must include an 'id' or 'recordId' field.
   */
  async createDraftCopy(recordId: string, input: { recordId?: string; payload?: Record<string, unknown>; expectedSha?: string }): Promise<WriteResponse> {
    return request<WriteResponse>(`/records/${encodeURIComponent(recordId)}/draft-copy`, { method: 'POST', body: JSON.stringify(input) })
  },

  async listRecordRevisions(recordId: string): Promise<{ records: RecordEnvelope[] }> {
    return request(`/records/${encodeURIComponent(recordId)}/revisions`)
  },

  async acceptProtocolGraph(recordId: string, expectedSha: string): Promise<WriteResponse> {
    return request(`/records/${encodeURIComponent(recordId)}/accept-graph`, { method: 'POST', body: JSON.stringify({ expectedSha }) })
  },

  async createRecord(
    schemaId: string,
    payload: Record<string, unknown>
  ): Promise<WriteResponse> {
    return request<WriteResponse>('/records', {
      method: 'POST',
      body: JSON.stringify({ schemaId, payload }),
    })
  },

  /**
   * Mint a signature (password step-up) for a subject record: POST /signatures.
   * The signer identity ALWAYS comes from the session user — no signer field
   * is sent (the server would ignore one; SignatureHandlers.ts:43-48,102).
   * Errors are NOT caught: `ApiError` propagates so callers can read
   * `status`/`code` (e.g. `isReauthFailure`). The password appears in this one
   * request body only.
   */
  async createSignature(input: CreateSignatureInput): Promise<SignatureResult> {
    return request<SignatureResult>('/signatures', {
      method: 'POST',
      body: JSON.stringify({
        subject: {
          recordId: input.subjectRecordId,
          ...(input.lifecycleId ? { lifecycleId: input.lifecycleId } : {}),
          ...(input.targetState ? { targetState: input.targetState } : {}),
        },
        action: input.action,
        ...(input.expectedContentHash ? {expectedContentHash:input.expectedContentHash} : {}),
        ...(input.statement ? { statement: input.statement } : {}),
        password: input.password,
      }),
    })
  },

  /**
   * Update an existing record.
   * `options` merges at the PUT body TOP LEVEL next to `payload` (server
   * reads `signatureRefs` at RecordHandlers.ts:637-639, not inside payload).
   * Absent option keys stay out of the body, so two-arg calls are unchanged.
   */
  async updateRecord(
    recordId: string,
    payload: Record<string, unknown>,
    options?: { signatureRefs?: string[]; message?: string; expectedSha?: string; inquiryProposalId?: string }
  ): Promise<WriteResponse> {
    return request<WriteResponse>(`/records/${encodeURIComponent(recordId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        payload,
        ...(options?.inquiryProposalId ? { inquiryProposalId: options.inquiryProposalId } : {}),
        ...(options?.signatureRefs ? { signatureRefs: options.signatureRefs } : {}),
        ...(options?.message ? { message: options.message } : {}),
        ...(options?.expectedSha ? { expectedSha: options.expectedSha } : {}),
      }),
    })
  },

  // === Event Graph API ===

  /**
   * Save an event graph (create or update).
   */
  async saveEventGraph(
    eventGraphId: string | null,
    payload: {
      events: unknown[]
      methodInstances?: import('../../types/protocolLibrary').ProtocolMethodInstance[]
      labwares: unknown[]
      runId?: string
      name?: string
      links?: { studyId?: string; experimentId?: string; runId?: string }
      status?: 'inbox' | 'filed' | 'draft'
      deckLayout?: unknown
      editorLayout?: unknown
    },
    acceptProtocolSource = false,
    concurrency?: { creationId?: string; expectedSha?: string },
  ): Promise<WriteResponse> {
    const recordId = eventGraphId || concurrency?.creationId || generateEventGraphId()
    const body = {
      schemaId: 'https://computable-lab.com/schema/computable-lab/event-graph.schema.yaml',
      payload: {
        id: recordId,
        // Without an explicit kind the store files the record under
        // records/unknown/ and kind-filtered queries miss it.
        kind: 'event-graph',
        ...payload,
      },
    }

    const result = eventGraphId
      ? await request<WriteResponse>(`/records/${encodeURIComponent(eventGraphId)}`, {
          method: 'PUT', body: JSON.stringify({ payload: body.payload, ...(concurrency?.expectedSha ? { expectedSha: concurrency.expectedSha } : {}) }),
        })
      : await request<WriteResponse>('/records', { method: 'POST', body: JSON.stringify(body) })
    const saved = result.record
    if (acceptProtocolSource && (saved?.payload as Record<string, unknown>)?.protocolSource) {
      await apiClient.acceptProtocolGraph(saved.recordId, saved.meta?.contentSha ?? saved.meta?.commitSha ?? '')
      return { ...result, record: await apiClient.getRecord(saved.recordId) }
    }
    return result
  },

  /**
   * Load an event graph by ID.
   */
  async loadEventGraph(eventGraphId: string): Promise<{
    id: string
    methodInstances?: import('../../types/protocolLibrary').ProtocolMethodInstance[]
    events: unknown[]
    labwares: unknown[]
    runId?: string
    name?: string
    deckLayout?: unknown
    editorLayout?: unknown
  }> {
    try {
      const response = await request<RecordResponse>(`/records/${encodeURIComponent(eventGraphId)}`)
      return response.record.payload as {
        id: string
        methodInstances?: import('../../types/protocolLibrary').ProtocolMethodInstance[]
    events: unknown[]
        labwares: unknown[]
        runId?: string
        name?: string
        deckLayout?: unknown
        editorLayout?: unknown
      }
    } catch (error) {
      // A 404 from /records/:id may be a genuinely missing record OR an access denial (the record route denies as NOT_FOUND) — surface it, never re-fetch through an unchecked route.
      throw error
    }
  },

  /**
   * List all event graphs.
   */
  async listEventGraphs(): Promise<RecordEnvelope[]> {
    const schemaId = encodeURIComponent('https://computable-lab.com/schema/computable-lab/event-graph.schema.yaml')
    const response = await request<RecordsResponse>(`/records?schemaId=${schemaId}`)
    return response.records
  },

  /**
   * Save an anonymized (prompt → accepted/confirmed graph) pair to the
   * cl-appliance Corpus Service via the server-side bridge (THE MOAT).
   * Best-effort: the server never lets a corpus failure break the app save.
   */
  async saveCorpusEntry(entry: {
    source: 'protocol-loop' | 'event-editor'
    sourceType: 'app'
    prompt: {
      user: string
      system?: string
      deck?: string
      bindings?: string[]
      step_context?: Record<string, unknown>
    }
    acceptedGraph: Record<string, unknown>
    confirmedBy: 'user' | 'accepted-EVG'
    corrections?: Array<Record<string, unknown>>
  }): Promise<{ ok: boolean; entryId?: string; deduped?: boolean; error?: string }> {
    const response = await request<{ ok: boolean; entryId?: string; deduped?: boolean; error?: string }>(
      '/corpus/entries',
      { method: 'POST', body: JSON.stringify(entry) },
    )
    return response
  },

  async getPlatforms(): Promise<PlatformManifest[]> {
    const response = await request<{ platforms: PlatformManifest[] }>('/platforms')
    return response.platforms
  },

  async getPlatform(platformId: string): Promise<PlatformManifest> {
    const response = await request<{ platform: PlatformManifest }>(`/platforms/${encodeURIComponent(platformId)}`)
    return response.platform
  },

  async getFormulationsSummary(params: {
    q?: string
    outputSpecId?: string
    hasAvailableInstances?: boolean
    limit?: number
  } = {}): Promise<FormulationSummary[]> {
    const search = new URLSearchParams()
    if (params.q) search.set('q', params.q)
    if (params.outputSpecId) search.set('outputSpecId', params.outputSpecId)
    if (params.hasAvailableInstances !== undefined) search.set('hasAvailableInstances', String(params.hasAvailableInstances))
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const suffix = search.toString() ? `?${search.toString()}` : ''
    const response = await request<{ items: FormulationSummary[] }>(`/materials/formulations/summary${suffix}`)
    return response.items
  },

  async getMaterialInventory(params: {
    recipeId?: string
    materialSpecId?: string
    status?: string
    q?: string
    limit?: number
  } = {}): Promise<MaterialInventoryItem[]> {
    const search = new URLSearchParams()
    if (params.recipeId) search.set('recipeId', params.recipeId)
    if (params.materialSpecId) search.set('materialSpecId', params.materialSpecId)
    if (params.status) search.set('status', params.status)
    if (params.q) search.set('q', params.q)
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const suffix = search.toString() ? `?${search.toString()}` : ''
    const response = await request<{ items: MaterialInventoryItem[] }>(`/materials/inventory${suffix}`)
    return response.items
  },

  async createFormulation(payload: CreateFormulationRequest): Promise<{
    success: boolean
    materialId?: string
    materialSpecId: string
    recipeId: string
  }> {
    return request('/materials/formulations', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async draftFormulationFromText(payload: {
    prompt: string
  }): Promise<FormulationCopilotResponse> {
    return request('/materials/formulations/copilot/draft-from-text', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async explainFormulationDraft(payload: {
    draft: FormulationCopilotDraft
  }): Promise<FormulationCopilotResponse> {
    return request('/materials/formulations/copilot/explain', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async suggestMissingFormulationFields(payload: {
    draft: FormulationCopilotDraft
  }): Promise<FormulationCopilotResponse> {
    return request('/materials/formulations/copilot/suggest-missing', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async flattenFormulationComposition(payload: {
    draft: FormulationCopilotDraft
  }): Promise<FormulationCopilotResponse> {
    return request('/materials/formulations/copilot/flatten', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async executeRecipe(
    recipeId: string,
    payload: {
      scale?: number
      outputCount?: number
      outputMode?: 'batch' | 'batch-and-split'
      outputVolume?: { value: number; unit: string }
      bindings?: Record<string, { aliquotId: string }>
      outputMetadata?: {
        containerType?: string
        storageLocation?: string
        barcodePrefix?: string
      }
      notes?: string
    } = {}
  ): Promise<ExecuteRecipeResponse> {
    return request(`/materials/recipes/${encodeURIComponent(recipeId)}/execute`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async searchVendorProducts(params: {
    q: string
    category?: 'labware'
    vendors?: VendorName[]
    limit?: number
  }, signal?: AbortSignal): Promise<VendorSearchResponse> {
    const qs = new URLSearchParams({ q: params.q })
    if (params.category) qs.set('category', params.category)
    if (params.vendors?.length) qs.set('vendors', params.vendors.join(','))
    if (typeof params.limit === 'number') qs.set('limit', String(params.limit))
    return request<VendorSearchResponse>(`/vendors/search?${qs.toString()}`, signal ? {signal} : {})
  },


  async searchGraphLemurVendorPdfs(params: {
    reviewed?: boolean
    purpose?: string
    q: string
    vendors?: VendorName[]
    limit?: number
  }): Promise<GraphLemurPdfSearchResponse> {
    const qs = new URLSearchParams({ q: params.q })
    if (params.reviewed) qs.set('reviewed','1')
    if (params.purpose) qs.set('purpose', params.purpose)
    if (params.vendors?.length) qs.set('vendors', params.vendors.join(','))
    if (typeof params.limit === 'number') qs.set('limit', String(params.limit))
    return request<GraphLemurPdfSearchResponse>(`/vendors/graph-lemur/pdfs?${qs.toString()}`)
  },

  async prepareFamilyReview(runId: string, familyId: string): Promise<{ workbench: ProtocolSourceCheckpoint }> {
    return request(`/runs/${encodeURIComponent(runId)}/protocol-family/${encodeURIComponent(familyId)}/review`, { method: 'POST', body: '{}' })
  },
  async getProtocolSource(runId: string): Promise<{ workbench: ProtocolSourceCheckpoint | null }> {
    return request(`/runs/${encodeURIComponent(runId)}/protocol-source`)
  },
  async getRunExecution(runId:string):Promise<import('../../types/runExecution').RunExecutionView>{return request('/runs/'+encodeURIComponent(runId)+'/execution-view')},
  async getProtocolLibrary(runId:string,protocolId?:string,sourceRevisionId?:string):Promise<import('../../types/protocolLibrary').ProtocolLibraryContext>{return request(`/runs/${encodeURIComponent(runId)}/protocol-library${protocolId?'?protocolId='+encodeURIComponent(protocolId)+(sourceRevisionId?'&sourceRevisionId='+encodeURIComponent(sourceRevisionId):''):''}`)},
  async getPublishedMethod(methodId:string,revisionId:string):Promise<{methodId:string;revisionRef:import('../../types/protocolLibrary').MethodRevisionRef;protocol:Record<string,unknown>;publication:Record<string,unknown>}>{return request(`/protocol-library/${encodeURIComponent(methodId)}?revisionId=${encodeURIComponent(revisionId)}`)},
  async getNativeDraft(draftId:string):Promise<{status:string;input:{adapter:string;intent:Record<string,unknown>};compiled:NativeDraftCompileResponse;accepted?:NativeDraftAcceptResponse}>{return request(`/drafts/${encodeURIComponent(draftId)}`)},
  async rejectNativeDraft(identity:{draftId:string;revision:number;reviewHash:string}):Promise<{rejected:boolean;agentTaskView?:import('../../types/agentTask').AgentTaskView}>{return request('/drafts/reject',{method:'POST',body:JSON.stringify(identity)})},

  async workingLinks(runId:string):Promise<Array<{role:'protocol'|'formulation';sourceId:string;sourceToken:string;title:string;stale:boolean;pending:boolean;limited:boolean;rows:Array<{stepId:string;label:string;page:number;quote:string;section:string}>}>>{
    return request('/workspace/links/'+encodeURIComponent(runId))
  },
  async removeWorkingLink(runId:string,link:{role:string;sourceId:string;sourceToken:string}){
    const {role,sourceId,sourceToken}=link
    return request('/workspace/links/'+encodeURIComponent(runId)+'/remove',{method:'POST',body:JSON.stringify({role,sourceId,sourceToken})})
  },
  async getProtocolAuthoring(runId: string): Promise<ProtocolAuthoringView> {
    return request(`/runs/${encodeURIComponent(runId)}/protocol-authoring`)
  },
  async getProtocolMethod(protocolId:string,revisionId:string):Promise<import('../../types/protocolWorkbench').ProtocolMethodView>{
    return request(`/protocols/${encodeURIComponent(protocolId)}/effective?revisionId=${encodeURIComponent(revisionId)}`)
  },
  async getRunProtocolView(runId: string, protocolId: string): Promise<{ procedures?:import('../../types/protocolWorkbench').ReferencedProcedure[]; protocolId: string; protocol: RecordEnvelope; revisionRef?: { id: string }; sourceContext?:{recordId:string;revisionRef?:{id:string};text:string}; localMethod?:import('../../types/protocolWorkbench').ProtocolMethodView['localMethod']; readOnly: boolean; inspection?:import('../../types/protocolInspection').ProtocolInspection; bindings: unknown }> {
    return request(`/runs/${encodeURIComponent(runId)}/protocol-view?protocolId=${encodeURIComponent(protocolId)}`)
  },
  async getProtocolAcceptance(runId: string): Promise<ProtocolAcceptanceView> {
    return request(`/runs/${encodeURIComponent(runId)}/protocol-acceptance`)
  },

  async updateProtocolAcceptance(runId: string, intent: ProtocolAcceptanceRequest): Promise<ProtocolAcceptanceView> {
    return request(`/runs/${encodeURIComponent(runId)}/protocol-acceptance`, { method: 'POST', body: JSON.stringify(intent) })
  },

  async updateProtocolAuthoring(runId: string, intent: ProtocolAuthoringRequest): Promise<ProtocolAuthoringView> {
    return request(`/runs/${encodeURIComponent(runId)}/protocol-authoring`, { method: 'POST', body: JSON.stringify(intent) })
  },

  async acquireProtocolSource(runId: string, source: ProtocolSourceRequest): Promise<{ workbench: ProtocolSourceCheckpoint }> {
    return request(`/runs/${encodeURIComponent(runId)}/protocol-source`, { method: 'POST', body: JSON.stringify(source) })
  },

  async ingestGraphLemurVendorPdf(params: {
    sourceOnly?: boolean
    url: string
    title?: string
    vendor?: string
    /** When supplied, server persists the PDF as a study-scoped artifact. */
    studyId?: string
    /** Origin query string — kept with the artifact's `source.query` for provenance. */
    query?: string
  }): Promise<GraphLemurPdfIngestResponse> {
    return request<GraphLemurPdfIngestResponse>('/vendors/graph-lemur/pdfs/ingest', {
      method: 'POST',
      body: JSON.stringify(params),
    })
  },

  async uploadGraphLemurVendorPdf(params: {
    url?: string
    title?: string
    vendor?: string
    studyId?: string
    query?: string
    fileName?: string
    contentBase64: string
  }): Promise<GraphLemurPdfIngestResponse> {
    return request<GraphLemurPdfIngestResponse>('/vendors/graph-lemur/pdfs/upload', {
      method: 'POST',
      body: JSON.stringify(params),
    })
  },

  async createVendorPdfExtractionDraft(
    vendorPdfId: string,
    body?: { regenerate?: boolean; title?: string },
  ): Promise<{ success: boolean; draftId?: string; candidateCount?: number }> {
    return request<{ success: boolean; draftId?: string; candidateCount?: number }>(
      `/extraction/vendor-pdfs/${encodeURIComponent(vendorPdfId)}/draft`,
      {
        method: 'POST',
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    )
  },

  async searchEquipmentExa(params: {
    q: string
    limit?: number
  }): Promise<EquipmentExaSearchResponse> {
    const qs = new URLSearchParams({ q: params.q })
    if (typeof params.limit === 'number') qs.set('limit', String(params.limit))
    return request<EquipmentExaSearchResponse>(`/equipment/exa-search?${qs.toString()}`)
  },

  async createEquipmentFromExaCandidate(candidate: EquipmentExaSearchResult): Promise<EquipmentFromExaResponse> {
    return request<EquipmentFromExaResponse>('/equipment/from-exa', {
      method: 'POST',
      body: JSON.stringify({ candidate }),
    })
  },

  async searchVendorExa(params: {
    q: string
    category?: VendorExaCategory
    limit?: number
  }): Promise<VendorExaSearchResponse> {
    return request<VendorExaSearchResponse>('/vendor/exa/search', {
      method: 'POST',
      body: JSON.stringify({
        q: params.q,
        ...(params.category ? { category: params.category } : {}),
        ...(typeof params.limit === 'number' ? { limit: params.limit } : {}),
      }),
    })
  },

  async createFromVendorExa(candidate: VendorExaHit): Promise<VendorFromExaResponse> {
    return request<VendorFromExaResponse>('/vendor/exa/from', {
      method: 'POST',
      body: JSON.stringify({ candidate }),
    })
  },

  async extractVendorProductDocument(
    vendorProductId: string,
    payload: VendorDocumentExtractionRequest,
  ): Promise<VendorDocumentExtractionResponse> {
    return request<VendorDocumentExtractionResponse>(`/vendors/${encodeURIComponent(vendorProductId)}/documents/extract`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async extractSpecSheetProposals(params: {
    url: string
    recordKind: string
  }): Promise<SpecSheetExtractResult> {
    return request<SpecSheetExtractResult>('/ingestion/spec-sheet/extract', {
      method: 'POST',
      body: JSON.stringify({ url: params.url, recordKind: params.recordKind }),
    })
  },

  async resolveOntologyMolecularWeight(params: {
    namespace?: string
    id?: string
    label?: string
    uri?: string
  }): Promise<MolecularWeightResolutionResponse> {
    const search = new URLSearchParams()
    if (params.namespace) search.set('namespace', params.namespace)
    if (params.id) search.set('id', params.id)
    if (params.label) search.set('label', params.label)
    if (params.uri) search.set('uri', params.uri)
    return request<MolecularWeightResolutionResponse>(`/chemistry/molecular-weight?${search.toString()}`)
  },

  async searchMaterials(params: {
    q?: string
    limit?: number
    category?: string
    status?: string
    vendor?: string
    derivationType?: string
  } = {}): Promise<{ items: MaterialSearchItem[] }> {
    const qs = new URLSearchParams()
    if (params.q) qs.set('q', params.q)
    if (typeof params.limit === 'number') qs.set('limit', String(params.limit))
    if (params.category) qs.set('category', params.category)
    if (params.status) qs.set('status', params.status)
    if (params.vendor) qs.set('vendor', params.vendor)
    if (params.derivationType) qs.set('derivationType', params.derivationType)
    const suffix = qs.toString()
    return request(`/materials/search${suffix ? `?${suffix}` : ''}`)
  },

  async getMaterial(recordId: string): Promise<RecordEnvelope> {
    const response = await request<{ record: RecordEnvelope }>(`/materials/${encodeURIComponent(recordId)}`)
    return response.record
  },


  /**
   * L2-CLARIFY-PICKER-1 OQ1: the response carries the declared
   * `candidateRanking` policy when the registry declares it — ABSENT
   * (never synthesized, never undefined) when it does not. The app-side
   * comparator (slashMenu/policy.ts) reads it from this one cached GET.
   */
  async listMaterialProfiles(): Promise<{
    version: number
    profiles: MaterialProfile[]
    candidateRanking?: CandidateRanking
  }> {
    return request('/materials/profiles')
  },

  async getMaterialProfile(profileId: string): Promise<{ profile: MaterialProfile }> {
    return request(`/materials/profiles/${encodeURIComponent(profileId)}`)
  },

  async groundOntologyMaterial(body: {
    ontologyRef: MaterialRefInput
    domainHint?: string
    profileId?: string
    sourceLabel?: string
  }): Promise<{ materialRef: MaterialRefInput; profileId: string }> {
    return request('/materials/ground-ontology', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /**
   * Resolve a noun to ranked, ontology-grounded CURIE candidates via the
   * resolve() spine. Used by the slash menu, the TapTab copilot, and the
   * material picker so all three ground terms the same way.
   */
  async resolve(body: {
    term: string
    surface?: string
    kinds?: string[]
    level?: ResolveCandidate['level']
    limit?: number
    /**
     * Skip remote tiers (OLS4, vendor). Used by the slash menu's first
     * paint so the user sees local results in <100ms; the second call
     * (without this flag) streams the slower remote tiers in via the
     * resolver's onUpdate callback.
     */
    localOnly?: boolean
  }): Promise<{ candidates: ResolveCandidate[] }> {
    return request('/resolve', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async labwareTemplates(): Promise<{ templates: LabwareTemplate[] }> {
    return request('/labware-definitions/templates')
  },

  async searchLabwareDefinitions(body: {
    q?: string
    limit?: number
  }): Promise<{ hits: LabwareDefinitionSearchHit[]; total: number }> {
    return request('/labware-definitions/search', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async updateMaterialStatus(recordId: string, body: { status: string; note?: string; changedAt?: string }): Promise<{ success: true; status: string }> {
    return request(`/materials/${encodeURIComponent(recordId)}/status`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getMaterialLineage(recordId: string): Promise<MaterialLineageResponse> {
    return request(`/materials/${encodeURIComponent(recordId)}/lineage`)
  },

  async createMaterialInstance(body: MaterialInstanceCreateRequest): Promise<{ success: true; materialInstanceId: string }> {
    return request('/materials/instances', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async splitMaterialInstance(
    materialInstanceId: string,
    body: {
      items?: Array<{
        id?: string
        name?: string
        volume?: QuantityValue
        lot?: Record<string, unknown>
        storage?: Record<string, unknown>
        tags?: string[]
      }>
      count?: number
      defaultVolume?: QuantityValue
    },
  ): Promise<{ success: true; aliquotIds: string[] }> {
    return request(`/materials/instances/${encodeURIComponent(materialInstanceId)}/split`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async createMaterialDerivation(body: MaterialDerivationCreateRequest): Promise<{ success: true; derivationId: string; materialInstanceId: string }> {
    return request('/materials/derivations', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async promoteMaterialFromContext(body: PromoteMaterialFromContextRequest): Promise<{ success: true; materialInstanceId: string; derivationId?: string }> {
    return request('/materials/promote-from-context', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getLabSettings(): Promise<LabSettings> {
    return request<LabSettings>('/settings/lab')
  },

  /**
   * Switch the lab's policy bundle (QMS-8 / Defect L1-A). PATCHes
   * /settings/lab with {policyBundleId} only; the server validates the id
   * against the bundle registry (unknown id -> actionable 400 naming the bad
   * id + known ids), gates the switch on the admin role (403 FORBIDDEN),
   * persists via the config writer, and answers with the same LabSettings
   * body GET /settings/lab returns. Server rejections ({error, message})
   * surface as ApiError so the Settings page can show the server's reason.
   */
  async patchLabSettings(patch: { policyBundleId: string }): Promise<LabSettings> {
    return request<LabSettings>('/settings/lab', {
      method: 'PATCH',
      body: JSON.stringify({ policyBundleId: patch.policyBundleId }),
    })
  },

  async getOwnershipPolicy(): Promise<OwnershipPolicyResponse> {
    return request<OwnershipPolicyResponse>('/settings/ownership-policy')
  },

  /**
   * QMS8-A: read the permissions & roles aggregate (grants + declared roles +
   * coverage + bundle) for the Settings "Permissions & roles" section. Any
   * authenticated local user may read it; server refusals surface as ApiError
   * so the section can render the error law (row above the controls).
   */
  async getPermissions(): Promise<PermissionsResponse> {
    return request<PermissionsResponse>('/settings/permissions')
  },

  /**
   * Replace the lab ownership policy (OWN-11 / §T11). PUT is a WHOLESALE
   * payload replace — the body is the full record payload (kindRules ARRAY,
   * exactly what the settings YAML editor shows). The server validates it
   * against the ownership-policy schema (422 INVALID_POLICY + validation
   * errors), gates it on the admin role (403 ACCESS_DENIED), and answers
   * with {success:true, record} (OwnershipPolicyHandlers.ts:133 — NOT a
   * WriteResponse). Server rejections surface as ApiError with
   * status/code/validation.
   */
  async putOwnershipPolicy(payload: Record<string, unknown>): Promise<{ success: true; record: RecordEnvelope }> {
    return request<{ success: true; record: RecordEnvelope }>('/settings/ownership-policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    })
  },

  async listSemanticsInstruments(params: {
    instrumentType?: string
  } = {}): Promise<{ items: InstrumentDefinition[] }> {
    const qs = new URLSearchParams()
    if (params.instrumentType) qs.set('instrumentType', params.instrumentType)
    return request(`/semantics/instruments${qs.toString() ? `?${qs.toString()}` : ''}`)
  },

  async listSemanticsReadouts(params: {
    instrumentType?: string
  } = {}): Promise<{ items: ReadoutDefinition[] }> {
    const qs = new URLSearchParams()
    if (params.instrumentType) qs.set('instrumentType', params.instrumentType)
    return request(`/semantics/readouts${qs.toString() ? `?${qs.toString()}` : ''}`)
  },

  async listSemanticsAssays(params: {
    instrumentType?: string
  } = {}): Promise<{ items: AssayDefinition[] }> {
    const qs = new URLSearchParams()
    if (params.instrumentType) qs.set('instrumentType', params.instrumentType)
    return request(`/semantics/assays${qs.toString() ? `?${qs.toString()}` : ''}`)
  },

  async listMeasurementContexts(sourceRef: string): Promise<{ items: MeasurementContextRecord[]; versions?: Record<string, string> }> {
    const qs = new URLSearchParams({ sourceRef })
    return request(`/semantics/measurement-contexts?${qs.toString()}`)
  },

  async listWellGroups(sourceRef: string): Promise<{ items: WellGroupRecord[]; versions?: Record<string, string> }> {
    const qs = new URLSearchParams({ sourceRef })
    return request(`/semantics/well-groups?${qs.toString()}`)
  },

  async createWellGroup(body: CreateWellGroupRequest): Promise<{ success: true; wellGroupId: string }> {
    return request('/semantics/well-groups', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async createMeasurementContext(body: CreateMeasurementContextRequest): Promise<{ success: true; measurementContextId: string }> {
    return request('/semantics/measurement-contexts', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async listWellRoleAssignments(measurementContextRef: string): Promise<{ items: WellRoleAssignmentRecord[]; versions?: Record<string, string> }> {
    const qs = new URLSearchParams({ measurementContextRef })
    return request(`/semantics/well-role-assignments?${qs.toString()}`)
  },

  /**
   * Read-only preview of the deterministic well-context derivation for a
   * measurement context's source + selected wells (or a non-plate subject).
   * Mirrors GET /semantics/well-context-preview — zero record writes.
   */
  async previewWellContext(params: {
    measurementContextRef: string
    wells?: string[]
    subjectId?: string
    subjectType?: string
  }): Promise<WellContextPreviewResponse> {
    const qs = new URLSearchParams({ measurementContextRef: params.measurementContextRef })
    if (params.wells?.length) qs.set('wells', params.wells.join(','))
    if (params.subjectId) qs.set('subjectId', params.subjectId)
    if (params.subjectType) qs.set('subjectType', params.subjectType)
    return request(`/semantics/well-context-preview?${qs.toString()}`)
  },

  async createWellRoleAssignment(body: CreateWellRoleAssignmentRequest): Promise<{ success: true; assignmentId: string; generatedRecordIds: string[]; wellGroupRef?: MaterialRefInput }> {
    return request('/semantics/well-role-assignments', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /**
   * Controls Plan 3 (M1) — deterministic lab-memory pattern lookup for the
   * queried wells/ingredients. Zero record writes (GET only).
   */
  async listControlPatterns(params: {
    measurementContextRef: string
    wells?: string[]
    subjectId?: string
    subjectType?: string
    readoutDefRef?: string
  }): Promise<ControlPatternLookupResponse> {
    const qs = new URLSearchParams({ measurementContextRef: params.measurementContextRef })
    if (params.wells?.length) qs.set('wells', params.wells.join(','))
    if (params.subjectId) qs.set('subjectId', params.subjectId)
    if (params.subjectType) qs.set('subjectType', params.subjectType)
    if (params.readoutDefRef) qs.set('readoutDefRef', params.readoutDefRef)
    return request(`/semantics/control-patterns?${qs.toString()}`)
  },

  /**
   * Controls Plan 3 (M2) — translate a one-sentence control description
   * through the deterministic compiler. Compile-only: zero record writes;
   * Accept goes through createWellRoleAssignment (no second writer).
   */
  async proposeControlTranslation(body: {
    measurementContextRef: string
    wells?: string[]
    readoutDefRef?: string
    description: string
  }): Promise<ControlTranslationResponse> {
    return request('/semantics/control-translation/propose', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /**
   * Controls Plan 2 — read-only preview of the control evaluation for one
   * observable. Zero record writes: renders the per-observable verdict.
   */
  async previewControlEvaluation(body: ControlEvaluationRequestBody): Promise<ControlEvaluationPreviewResponse> {
    return request('/semantics/control-evaluation-preview', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /**
   * Controls Plan 2 — explicit save/publish of the evaluated control as a
   * native EVD-* evidence record. Idempotent by request hash.
   */
  async publishControlEvaluation(body: ControlEvaluationRequestBody): Promise<ControlEvaluationPublishResponse> {
    return request('/semantics/control-evaluation', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getRunWorkspace(runId: string): Promise<RunWorkspaceResponse> {
    return request(`/runs/${encodeURIComponent(runId)}/workspace`)
  },

  /**
   * Materials + labware used across a project's runs (their method event
   * graphs), each anchored to the experiment/run it appears in. Surfaces
   * run-embedded usage that isn't a studyId-linked record in the Find tab.
   */
  async getStudyInventoryUsage(studyId: string): Promise<StudyInventoryUsageResponse> {
    return request(`/studies/${encodeURIComponent(studyId)}/inventory-usage`)
  },

  async getRunAnalysisBundle(runId: string): Promise<RunAnalysisBundle> {
    return request(`/runs/${encodeURIComponent(runId)}/analysis-bundle`)
  },

  async getRunAiContext(runId: string, tab: string): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/ai-context?tab=${encodeURIComponent(tab)}`)
  },

  // === Result-to-Evidence Pipeline ===

  interpretResults(runId: string, body: { measurementContextIds?: string[] }): { url: string; init: RequestInit } {
    return {
      url: `${API_BASE}/runs/${encodeURIComponent(runId)}/results/interpret`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    }
  },

  assembleEvidence(runId: string, body: { measurementContextIds?: string[]; includeWellGrouping?: boolean }): { url: string; init: RequestInit } {
    return {
      url: `${API_BASE}/runs/${encodeURIComponent(runId)}/evidence/assemble`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    }
  },

  draftAssertions(runId: string, body: { evidenceIds?: string[]; checkContradictions?: boolean }): { url: string; init: RequestInit } {
    return {
      url: `${API_BASE}/runs/${encodeURIComponent(runId)}/assertions/draft`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    }
  },

  checkContradictions(runId: string, body: { statement: string; scope?: string }): { url: string; init: RequestInit } {
    return {
      url: `${API_BASE}/runs/${encodeURIComponent(runId)}/assertions/check-contradictions`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    }
  },

  async validateMeasurementParser(body: { parserId: string; path: string }): Promise<{ result: MeasurementParserValidationResult }> {
    return request('/measurements/validate-parser', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async uploadRawMeasurementFile(body: { runId?: string; fileName: string; contentBase64: string; binary?: boolean }): Promise<MeasurementUploadResponse> {
    return request('/measurements/upload-raw', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async ingestMeasurement(body: MeasurementIngestRequest): Promise<{ success: boolean; recordId?: string }> {
    return request('/measurements/ingest', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /** POST /plate-maps/export — export a plate-map CSV/TSV from an event graph. */
  async exportPlateMap(body: {
    eventGraphId: string
    labwareId?: string
    format?: 'csv' | 'tsv'
  }): Promise<{ content: string; format: 'csv' | 'tsv' }> {
    return request('/plate-maps/export', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  // ---- Analysis records ----

  async listAnalysisRevisions(): Promise<{ revisions: unknown[]; total: number }> {
    return request('/analysis-revisions')
  },

  async createAnalysisRevision(body: {
    title: string
    entryScript: string
    sdkVersion: string
    methodNotes?: string
    inputs?: Array<{ name: string; description?: string; dataKind?: string; required?: boolean }>
  }): Promise<{ success: boolean; recordId: string; revision: unknown }> {
    return request('/analysis-revisions', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async draftAnalysisRevision(body: {
    prompt: string
    inputs?: Array<{ name: string; dataKind: string; label?: string }>
    createRevision?: boolean
  }): Promise<{
    success: boolean
    attempts: number
    draft: {
      title: string
      entryScript: string
      methodNotes?: string
      inputs: Array<{ name: string; dataKind: string; description?: string; required?: boolean }>
      parameterSchema: Record<string, unknown>
    }
    recordId?: string
    revision?: unknown
  }> {
    return request('/analysis-revisions/draft', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getAnalysisRevision(id: string): Promise<{ record: { recordId: string; payload: Record<string, unknown> } }> {
    return request(`/analysis-revisions/${encodeURIComponent(id)}`)
  },

  async listAnalysisRuns(): Promise<{ runs: Array<{ recordId: string; payload: { id: string; title: string; status: string } }>; total: number }> {
    return request('/analysis-runs')
  },

  async createAnalysisRun(body: {
    title: string
    revisionRef: { kind: 'record'; id: string; type: 'analysis-revision' }
    inputs: Record<string, { kind: 'record'; id: string; type: string }>
    parameters?: Record<string, unknown>
  }): Promise<{ success: boolean; recordId: string; run: Record<string, unknown> }> {
    return request('/analysis-runs', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getAnalysisRun(id: string): Promise<{ record: { recordId: string; payload: Record<string, unknown> } }> {
    return request(`/analysis-runs/${encodeURIComponent(id)}`)
  },

  async executeAnalysisRun(id: string): Promise<{
    success: boolean
    recordId: string
    status: string
    manifest: { artifacts: unknown[]; views: unknown[]; metrics: unknown[] }
    artifactRefs: Record<string, { artifactRecordId: string; dataReferenceId?: string }>
  }> {
    return request(`/analysis-runs/${encodeURIComponent(id)}/execute`, {
      method: 'POST',
    })
  },

  async promoteAnalysisArtifact(
    id: string,
  ): Promise<{ success: boolean; artifactId: string; dataReferenceId: string; created: boolean }> {
    return request(`/analysis-artifacts/${encodeURIComponent(id)}/promote`, {
      method: 'POST',
    })
  },

  /** GC-10 OQ-1(a): read the stored bytes of a data-reference-backed analysis
   *  output artifact via the read-only content route (GET-only; the storage
   *  path is resolved server-side from the immutable DREF record — the client
   *  supplies ONLY the AOUT-* record id). The route answers with the envelope
   *  `{ artifactId, dataReferenceId, content }` whose `content` field is the
   *  artifact's stored JSON, PARSED — this method returns that `content`
   *  field directly (the unwrapped trace payload object), or null when the
   *  envelope carries no content (the route always fills it on 2xx). */
  async getAnalysisArtifactContent(id: string): Promise<unknown> {
    const res = await fetch(`${API_BASE}/analysis-artifacts/${encodeURIComponent(id)}/content`)
    if (!res.ok) {
      let detail = ''
      try {
        const body = (await res.json()) as { error?: string; message?: string }
        detail = body.message || body.error || ''
      } catch {
        detail = ''
      }
      throw new Error(detail || `analysis artifact content unavailable (HTTP ${res.status})`)
    }
    const body = (await res.json()) as { content?: unknown }
    return body && typeof body === 'object' && 'content' in body ? body.content : body
  },

  // === GC-12: the GC run-sheet attach/analyze routes (D4) ==================
  // Thin wrappers over the server's RunSheetHandlers glue. The server
  // propagates AcquisitionPackageError tokens as {error: TOKEN, message} —
  // these wrap that in AcquisitionPackageClientError so the attach panel can
  // render the NAMED token + message per token (the explicit failure
  // surfaces; GC-4's honest wording, no conflation).

  /**
   * Register a .D acquisition directory (GC-4 registration flow) and attach
   * the minted package to the target entry (the server glue does the entry
   * PUT). `deviceId` is the CONFIG storage device id (from GET /config) —
   * never a mount path. `entryRef` names the instrument-sequence-entry the
   * package attaches to; `sampleRef`/`sourceRunRef` ride the package record.
   * u1matbind (RUN-IS-THE-PROVENANCE-RECORD, 2026-11-14): `entryRef` is
   * OPTIONAL — the package may instead bind to the MATERIAL that went in via
   * `materialRef` (the server's RegisterBody already declared it optional;
   * this is the client side of the same contract — fixing only one side is
   * the shipped drift this closes). NEITHER may be sent: the server refuses
   * with the named token MATERIAL_OR_ENTRY_REQUIRED.
   * u1acqgraph (the door's run-scoped binding): `eventGraphRef` (the run's
   * method event-graph record) + `assayType` (the measurement schema's
   * assayType enum) — present for a run-scoped call (eventGraphRef present,
   * entryRef absent). The handler MINTS the run's ONE measurement record and
   * REQUIRES `assayType` for that path (ASSAY_TYPE_REQUIRED, never defaulted).
   */
  async registerAcquisitionPackage(body: {
    deviceId: string
    directoryKey: string
    entryRef?: { kind: 'record'; id: string; type: string }
    sampleRef?: { kind: 'record'; id: string; type: string; label?: string }
    materialRef?: { kind: 'record'; id: string; type: string; label?: string }
    sourceRunRef?: { kind: 'record'; id: string; type: string; label?: string }
    eventGraphRef?: { kind: 'record'; id: string; type: string }
    assayType?: 'qpcr' | 'plate_reader' | 'microscopy' | 'gc_fid' | 'gc_ms' | 'flow' | 'other'
  }): Promise<{ packageRecordId: string; packagePayload: Record<string, unknown>; entryRecordId: string }> {
    try {
      return await request<{ packageRecordId: string; packagePayload: Record<string, unknown>; entryRecordId: string }>(
        '/acquisition-packages/register',
        { method: 'POST', body: JSON.stringify(body) },
      )
    } catch (err) {
      throw toAcquisitionPackageClientError(err)
    }
  },

  /**
   * The VERIFY-FIRST input resolution (bait #11): the server re-verifies the
   * package (PACKAGE_HASH_DRIFT refused) and returns the pinned
   * `{signal, package}` data-reference input refs. The Analyze flow calls
   * THIS — never client-side input resolution from the ACQP payload.
   */
  async getPackageAnalysisInputs(
    packageId: string,
  ): Promise<{ signal: { kind: 'record'; id: string; type: 'data-reference' }; package: { kind: 'record'; id: string; type: 'data-reference' } }> {
    try {
      return await request<{ signal: { kind: 'record'; id: string; type: 'data-reference' }; package: { kind: 'record'; id: string; type: 'data-reference' } }>(
        `/acquisition-packages/${encodeURIComponent(packageId)}/analysis-inputs`,
        { method: 'POST' },
      )
    } catch (err) {
      throw toAcquisitionPackageClientError(err)
    }
  },

  async executeInstrumentApplianceJob(
    job: InstrumentApplianceJob,
    options?: { confirmLiveExecution?: boolean },
  ): Promise<InstrumentApplianceJobExecutionResult> {
    return request('/measurements/appliance-jobs/execute', {
      method: 'POST',
      body: JSON.stringify({
        job,
        ...(options?.confirmLiveExecution === true ? { confirmLiveExecution: true } : {}),
      }),
    })
  },

  // === Knowledge/Semantic API ===

  /**
   * Save multiple knowledge records (claims, assertions, evidence, contexts).
   * Used by the semantic compiler to persist compiled intents.
   * 
   * NOTE: Knowledge records need schema IDs. We infer from the 'kind' field.
   */
  async saveKnowledgeRecords(records: Array<{ id: string; record: Record<string, unknown> }>): Promise<{
    success: boolean
    saved: string[]
    failed: Array<{ id: string; error: string }>
  }> {
    const results = {
      success: true,
      saved: [] as string[],
      failed: [] as Array<{ id: string; error: string }>,
    }

    // Map kind to schema ID (exact IDs from backend /api/schemas)
    const schemaMap: Record<string, string> = {
      'claim': 'https://computable-lab.com/schema/computable-lab/claim.schema.yaml',
      'assertion': 'https://computable-lab.com/schema/computable-lab/assertion.schema.yaml',
      'evidence': 'https://computable-lab.com/schema/computable-lab/evidence.schema.yaml',
      'context': 'computable-lab/context',
    }

    // Save records sequentially to maintain dependencies
    for (const { id, record } of records) {
      try {
        // Determine schema from record kind (or lack thereof for context)
        const kind = (record as { kind?: string }).kind || 'context'
        const schemaId = schemaMap[kind]
        
        if (!schemaId) {
          throw new Error(`Unknown record kind: ${kind}`)
        }

        console.log(`Saving ${kind} record ${id} with schema ${schemaId}`)
        console.log('Record data:', JSON.stringify(record, null, 2))

        // Use createRecord (POST) for new records
        await this.createRecord(schemaId, record)
        results.saved.push(id)
        console.log(`✅ Successfully saved ${id}`)
      } catch (error) {
        results.success = false
        const errorMsg = error instanceof ApiError 
          ? `${error.message} (${error.status}): ${JSON.stringify(error.details)}`
          : error instanceof Error ? error.message : String(error)
        
        console.error(`❌ Failed to save ${id}:`, errorMsg)
        console.error('Record that failed:', record)
        
        results.failed.push({
          id,
          error: errorMsg,
        })
      }
    }

    return results
  },

  // === Config API ===

  /**
   * Get editable config (repositories + ai, secrets redacted).
   */
  async getConfig(): Promise<ConfigResponse> {
    return request<ConfigResponse>('/config')
  },

  /**
   * Sparse-update config. Returns updated config on success.
   */
  async patchConfig(patch: Record<string, unknown>): Promise<ConfigPatchResponse> {
    return request<ConfigPatchResponse>('/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
  },

  async testExaConfig(input: { apiKey?: string; baseUrl: string }) {
    return request<{ ok: boolean; message: string }>('/config/exa/test', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  },

  /**
   * Test AI settings and optionally discover provider models.
   */
  async testAiConfig(req: AiConnectionTestRequest): Promise<AiConnectionTestResponse> {
    return request<AiConnectionTestResponse>('/config/ai/test', {
      method: 'POST',
      body: JSON.stringify(req),
    })
  },

  /**
   * List saved AI profiles.
   */
  async listAiProfiles(): Promise<{
    profiles: Array<{
      name: string
      provider: string
      baseUrl: string
      model: string
      active: boolean
      /** Whether an API key is stored (blank field then means "keep existing"). */
      hasApiKey?: boolean
      /** Full inference block, secrets redacted — round-trip on save. */
      inference?: Record<string, unknown>
    }>
    activeProfile: string | null
  }> {
    return request('/config/ai/profiles')
  },

  /**
   * Save an AI profile (create or update).
   */
  async saveAiProfile(name: string, profile: { inference: Record<string, unknown>; agent?: Record<string, unknown> }): Promise<{ success: boolean; message?: string }> {
    return request(`/config/ai/profiles/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body: JSON.stringify(profile),
    })
  },

  /**
   * Activate an AI profile — copies its settings into the active inference config.
   */
  async activateAiProfile(name: string): Promise<{ success: boolean; message?: string; config?: unknown }> {
    return request(`/config/ai/profiles/${encodeURIComponent(name)}/activate`, {
      method: 'POST',
    })
  },

  /**
   * Delete an AI profile.
   */
  async deleteAiProfile(name: string): Promise<{ success: boolean; message?: string }> {
    return request(`/config/ai/profiles/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    })
  },

  async listIngestionJobs(): Promise<IngestionJobListResponse> {
    return request<IngestionJobListResponse>('/ingestion/jobs')
  },

  async getIngestionJob(id: string): Promise<IngestionJobDetail> {
    return request<IngestionJobDetail>(`/ingestion/jobs/${encodeURIComponent(id)}`)
  },

  async createIngestionJob(body: CreateIngestionJobRequest): Promise<IngestionJobDetail> {
    return request<IngestionJobDetail>('/ingestion/jobs', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  // The server reads every field as optional (`request.body?.source`), so the
  // body is optional here too — the job runs with its record's own defaults.
  async runIngestionJob(id: string, body: { source?: CreateIngestionJobRequest['source']; enableThinking?: boolean } = {}): Promise<IngestionJobDetail> {
    return request<IngestionJobDetail>(`/ingestion/jobs/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async attachIngestionExtractionSpec(jobId: string, extractionSpec: Record<string, unknown>): Promise<{ success: true; job: unknown }> {
    return request<{ success: true; job: unknown }>(`/ingestion/jobs/${encodeURIComponent(jobId)}/extraction-spec`, {
      method: 'POST',
      body: JSON.stringify({ extractionSpec }),
    })
  },

  async approveIngestionBundle(jobId: string, bundleId: string): Promise<IngestionJobDetail> {
    return request<IngestionJobDetail>(`/ingestion/jobs/${encodeURIComponent(jobId)}/bundles/${encodeURIComponent(bundleId)}/approve`, {
      method: 'POST',
    })
  },

  async publishIngestionBundle(jobId: string, bundleId: string): Promise<{ detail: IngestionJobDetail; publishResult: IngestionPublishResult }> {
    return request<{ detail: IngestionJobDetail; publishResult: IngestionPublishResult }>(`/ingestion/jobs/${encodeURIComponent(jobId)}/bundles/${encodeURIComponent(bundleId)}/publish`, {
      method: 'POST',
    })
  },

  // === AI Ingestion ===

  async inferSourceKind(body: { fileName: string; mimeType: string; preview: string }): Promise<SourceKindSuggestion> {
    return request<SourceKindSuggestion>('/ai/infer-source-kind', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async suggestIngestionMapping(body: { jobId: string; suggestedKind: string }): Promise<RunMappingResponse> {
    return request<RunMappingResponse>('/ai/suggest-ingestion-mapping', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async explainIngestionIssue(body: { issueId: string; jobId: string }): Promise<IssueExplanation> {
    return request<IssueExplanation>('/ai/explain-ingestion-issue', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async analyzeIngestion(file: File, prompt: string): Promise<AnalyzeIngestionResponse> {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('prompt', prompt)
    
    const url = `${API_BASE}/ai/analyze-ingestion`
    
    try {
      const response = await fetch(url, {
        method: 'POST',
        body: formData,
      })

      if (!response.ok) {
        throw await ApiError.fromResponse(response)
      }

      return await response.json() as AnalyzeIngestionResponse
    } catch (error) {
      if (ApiError.isApiError(error)) {
        throw error
      }
      if (error instanceof TypeError) {
        throw new NetworkError(`Failed to connect to server (/ai/analyze-ingestion): ${error.message}`)
      }
      throw error
    }
  },

  async extractProtocol(file: File): Promise<ExtractProtocolResponse> {
    const formData = new FormData()
    formData.append('file', file)

    const url = `${API_BASE}/ai/extract-protocol`

    try {
      const response = await fetch(url, {
        method: 'POST',
        body: formData,
      })

      if (!response.ok) {
        throw await ApiError.fromResponse(response)
      }

      return await response.json() as ExtractProtocolResponse
    } catch (error) {
      if (ApiError.isApiError(error)) {
        throw error
      }
      if (error instanceof TypeError) {
        throw new NetworkError(`Failed to connect to server (/ai/extract-protocol): ${error.message}`)
      }
      throw error
    }
  },

  // === Git API ===

  /**
   * Get git status (branch, modified files, etc).
   */
  async getGitStatus(): Promise<{
    success: boolean
    status?: {
      branch: string
      ahead: number
      behind: number
      modified: string[]
      staged: string[]
      untracked: string[]
      isClean: boolean
    }
    error?: string
  }> {
    return request('/git/status')
  },

  /**
   * Commit changes and push to remote.
   */
  async commitAndPush(message: string): Promise<{
    success: boolean
    commit?: {
      sha: string
      message: string
      author: string
      timestamp: string
    }
    error?: string
    pushed?: boolean
  }> {
    return request('/git/commit-push', {
      method: 'POST',
      body: JSON.stringify({ message, push: true }),
    })
  },

  /**
   * Pull latest changes from remote.
   */
  async gitSync(): Promise<{
    success: boolean
    result?: {
      success: boolean
      pulledCommits?: number
      status?: string
      error?: string
    }
    error?: string
  }> {
    return request('/git/sync', {
      method: 'POST',
    })
  },

  /**
   * Promote context(s) to reusable artifact(s) with provenance.
   */
  async promoteContext(requestBody: PromoteContextRequest): Promise<PromoteContextResponse> {
    return request<PromoteContextResponse>('/library/promote-context', {
      method: 'POST',
      body: JSON.stringify(requestBody),
    })
  },

  /**
   * List assets from a specific library category.
   */
  async getLibraryAssets(type: string, limit: number = 100): Promise<LibraryAssetListResponse> {
    return request<LibraryAssetListResponse>(`/library/${encodeURIComponent(type)}?limit=${limit}`)
  },

  async searchLibrary(params: {
    q?: string
    types?: string[]
    limit?: number
  } = {}): Promise<{ results: LibrarySearchResult[]; total: number }> {
    const search = new URLSearchParams()
    if (params.q) search.set('q', params.q)
    if (params.types?.length) search.set('types', params.types.join(','))
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const suffix = search.toString() ? `?${search.toString()}` : ''
    return request(`/library/search${suffix}`)
  },

  // === Component Graph API ===

  async listComponents(state?: 'draft' | 'published' | 'deprecated', limit: number = 100): Promise<ComponentListResponse> {
    const params = new URLSearchParams()
    if (state) params.set('state', state)
    params.set('limit', String(limit))
    const suffix = params.toString()
    return request<ComponentListResponse>(`/components${suffix ? `?${suffix}` : ''}`)
  },

  async createComponent(body: ComponentCreateRequest): Promise<ComponentCreateResponse> {
    return request<ComponentCreateResponse>('/components', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async updateComponent(componentId: string, body: Record<string, unknown>): Promise<ComponentCreateResponse> {
    return request<ComponentCreateResponse>(`/components/${encodeURIComponent(componentId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  },

  async getComponent(componentId: string): Promise<{ component: RecordEnvelope }> {
    return request<{ component: RecordEnvelope }>(`/components/${encodeURIComponent(componentId)}`)
  },

  async searchTemplates(params: {
    q?: string
    platform?: string
    deckVariant?: string
    experimentType?: string
    material?: string
    semantic?: string
    limit?: number
  } = {}): Promise<{ items: TemplateSearchResult[]; total: number }> {
    const search = new URLSearchParams()
    if (params.q) search.set('q', params.q)
    if (params.platform) search.set('platform', params.platform)
    if (params.deckVariant) search.set('deckVariant', params.deckVariant)
    if (params.experimentType) search.set('experimentType', params.experimentType)
    if (params.material) search.set('material', params.material)
    if (params.semantic) search.set('semantic', params.semantic)
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const suffix = search.toString() ? `?${search.toString()}` : ''
    return request(`/templates/search${suffix}`)
  },

  async materializeTemplate(
    templateId: string,
    bindings: TemplateLabwareBinding[] = []
  ): Promise<MaterializedTemplate> {
    return request(`/templates/${encodeURIComponent(templateId)}/materialize`, {
      method: 'POST',
      body: JSON.stringify({ bindings }),
    })
  },

  async publishComponent(componentId: string, version?: string, notes?: string): Promise<ComponentPublishResponse> {
    return request<ComponentPublishResponse>(`/components/${encodeURIComponent(componentId)}/publish`, {
      method: 'POST',
      body: JSON.stringify({
        ...(version ? { version } : {}),
        ...(notes ? { notes } : {}),
      }),
    })
  },

  async instantiateComponent(
    componentId: string,
    body: {
      sourceRef?: Record<string, unknown>
      componentVersionRef?: Record<string, unknown>
      bindings?: Record<string, unknown>
      renderMode?: 'collapsed' | 'expanded'
      notes?: string
    } = {}
  ): Promise<ComponentInstantiateResponse> {
    return request<ComponentInstantiateResponse>(`/components/${encodeURIComponent(componentId)}/instantiate`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getComponentInstanceStatus(instanceId: string): Promise<ComponentInstanceStatusResponse> {
    return request<ComponentInstanceStatusResponse>(`/components/instances/${encodeURIComponent(instanceId)}/status`)
  },

  async upgradeComponentInstance(instanceId: string): Promise<ComponentInstantiateResponse> {
    return request<ComponentInstantiateResponse>(`/components/instances/${encodeURIComponent(instanceId)}/upgrade`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
  },

  async suggestComponentsFromEventGraph(eventGraphId: string, minOccurrences: number = 2): Promise<ComponentSuggestionResponse> {
    return request<ComponentSuggestionResponse>('/components/suggest-from-event-graph', {
      method: 'POST',
      body: JSON.stringify({ eventGraphId, minOccurrences }),
    })
  },

  // === Protocol API ===

  async saveProtocolFromEventGraph(eventGraphId: string, title?: string, tags?: string[]): Promise<{ success: boolean; recordId: string }> {
    return request<{ success: boolean; recordId: string }>('/protocols/from-event-graph', {
      method: 'POST',
      body: JSON.stringify({
        eventGraphId,
        ...(title ? { title } : {}),
        ...(tags ? { tags } : {}),
      }),
    })
  },

  async listProtocols(limit: number = 200): Promise<RecordEnvelope[]> {
    const schemaId = encodeURIComponent('https://computable-lab.com/schema/computable-lab/protocol.schema.yaml')
    const response = await request<RecordsResponse>(`/records?schemaId=${schemaId}&limit=${limit}`)
    return response.records
  },

  // === Tag Suggestion API ===

  /**
   * Get tag/keyword suggestions from existing records.
   */
  async suggestTags(
    query: string,
    field: 'keywords' | 'tags',
    limit: number = 20,
  ): Promise<{ suggestions: Array<{ value: string; count: number }>; total: number }> {
    const params = new URLSearchParams({ q: query, field, limit: String(limit) })
    return request(`/tags/suggest?${params.toString()}`)
  },

  /**
   * Draft a record using AI from natural language prompt.
   * POSTs to /ai/draft-record with schemaId and prompt.
   */
  async draftRecord(
    schemaId: string,
    prompt: string
  ): Promise<{ success: boolean; payload?: Record<string, unknown>; error?: string; notes?: string[] }> {
    return request('/ai/draft-record', {
      method: 'POST',
      body: JSON.stringify({ schemaId, prompt }),
    })
  },

  /**
   * Precompile a record from search result context.
   * Takes a schema ID and search result context to produce a pre-filled record payload.
   * POSTs to /ai/precompile-record with schemaId, title, snippet, and optional url.
   */
  async precompileRecord(
    schemaId: string,
    title: string,
    snippet: string,
    url?: string
  ): Promise<{ success: boolean; payload?: Record<string, unknown>; error?: string; notes?: string[] }> {
    return request('/ai/precompile-record', {
      method: 'POST',
      body: JSON.stringify({ schemaId, title, snippet, url }),
    })
  },

  /**
   * Get related records (reverse references) for a given record.
   * Calls GET /records/:id/related?limit=<limit>
   */
  async getRelatedRecords(
    recordId: string,
    limit?: number
  ): Promise<{ related: Array<{ recordId: string; schemaId: string; kind: string; title: string; refField: string }> }> {
    const params = new URLSearchParams({ limit: String(limit || 50) })
    const response = await request<{ related: Array<{ recordId: string; schemaId: string; kind: string; title: string; refField: string }> }>(
      `/records/${encodeURIComponent(recordId)}/related?${params.toString()}`
    )
    return response
  },

  /**
   * Advance a record's lifecycle state by triggering an event.
   * Calls PUT /records/:recordId with the new state.
   */
  async advanceRecordState(
    recordId: string,
    event: string,
    actorId?: string
  ): Promise<WriteResponse> {
    return request<WriteResponse>(`/records/${encodeURIComponent(recordId)}/lifecycle/advance`, {
      method: 'PUT',
      body: JSON.stringify({ event, actorId }),
    })
  },

  /**
   * Fire-and-forget KV-cache pre-warm (POST /ai/context/warm). Sends the
   * same editor context (and conversation history) the next draft request
   * will carry, so the server can prefill the (system prompt + tools +
   * event graph) prefix on the idle GPU while the user is still typing.
   * Best-effort and never throws — warming is an optimization, not a
   * dependency; offline/disabled backends just skip it. Returns the cache
   * key + current warm status when accepted (so the UI can poll progress),
   * or null when warming is unavailable.
   */
  async warmAiContext(
    context: Record<string, unknown>,
    history?: Array<{ role: 'user' | 'assistant'; content: string }>,
    surface?: string
  ): Promise<{ key: string; status: AiWarmStatus } | null> {
    try {
      const res = await request<{ accepted: boolean; key?: string; status?: AiWarmStatus }>(
        '/ai/context/warm',
        {
          method: 'POST',
          body: JSON.stringify({
            context,
            ...(history?.length ? { history } : {}),
            // Must match the surface the next real request will send, so the
            // warm renders through the same prompt builder.
            ...(surface ? { surface } : {}),
          }),
        }
      )
      return res.accepted && res.key && res.status ? { key: res.key, status: res.status } : null
    } catch {
      return null
    }
  },

  /**
   * Poll the lifecycle of one warm key (GET /ai/context/warm/status).
   * Null on any failure — the indicator just hides.
   */
  async getAiWarmStatus(key: string): Promise<AiWarmStatus | null> {
    try {
      const res = await request<{ key: string; status: AiWarmStatus }>(
        `/ai/context/warm/status?key=${encodeURIComponent(key)}`
      )
      return res.status ?? null
    } catch {
      return null
    }
  },

  /**
   * Mint a new term into the lab's local namespace — the floor of the
   * ontology funnel (creation-entry-points spec §6). The server persists a
   * minimal draft record (e.g. a `material` with status: proposed) that the
   * resolve spine's tier-1 picks up on the next search.
   * Calls POST /vocab/mint.
   */
  async mintLocalTerm(
    refKind: string,
    label: string,
    sourceQuery?: string
  ): Promise<{ success: true; recordId: string; label: string; iri: string }> {
    return request<{ success: true; recordId: string; label: string; iri: string }>(
      '/vocab/mint',
      {
        method: 'POST',
        body: JSON.stringify({ refKind, label, ...(sourceQuery ? { sourceQuery } : {}) }),
      }
    )
  },

  /**
   * Add a term to the local vocabulary. Thin wrapper over mintLocalTerm kept
   * for the OntologySidebar "Add to vocabulary" flow's existing call shape.
   */
  async addLocalVocabTerm(
    refKind: string,
    term: { value: string; iri: string }
  ): Promise<{ success: boolean; termId?: string }> {
    const res = await apiClient.mintLocalTerm(refKind || 'material', term.value);
    return { success: true, termId: res.recordId };
  },

  /**
   * Search records by kind (type).
   * Calls GET /tree/search?q=<query>&kind=<kind>&limit=<limit>
   */
  async searchRecordsByKind(
    query: string,
    kind: string,
    limit: number = 15
  ): Promise<{ records: Array<{ recordId: string; title: string; kind: string }>; total: number }> {
    const params = new URLSearchParams({ q: query, kind, limit: String(limit) });
    const response = await fetch(`${API_BASE}/tree/search?${params.toString()}`, {
      headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      throw await ApiError.fromResponse(response);
    }
    return response.json() as Promise<{ records: Array<{ recordId: string; title: string; kind: string }>; total: number }>;
  },

  async bindProtocol(
    protocolId: string,
    bindings?: Record<string, unknown> & {
      executionPlanRef?: string | { kind?: string; id?: string; type?: string }
    }
  ): Promise<{ success: boolean; plannedRunId: string }> {
    return request<{ success: boolean; plannedRunId: string }>(`/protocols/${encodeURIComponent(protocolId)}/bind`, {
      method: 'POST',
      body: JSON.stringify({
        ...(bindings ? { bindings } : {}),
      }),
    })
  },

  // === Execution Planning API ===

  async validateExecutionPlan(executionPlanId: string): Promise<{
    success: boolean
    executionPlanId: string
    executionEnvironmentId: string
    eventGraphId: string
    validation: {
      valid: boolean
      issues: Array<{
        severity: 'error' | 'warning'
        code: string
        path: string
        message: string
      }>
    }
  }> {
    return request('/execution-plans/validate', {
      method: 'POST',
      body: JSON.stringify({ executionPlanId }),
    })
  },

  async emitExecutionPlan(
    executionPlanId: string,
    targetPlatform: string,
    options?: { assistEmitter?: 'default' | 'local' | 'pyalab' }
  ): Promise<{
    success: boolean
    executionPlanId: string
    robotPlanId: string
    emitter?: string
    emitterVersion?: string
    artifacts: Array<{
      target: 'pylabrobot' | 'pyalab' | 'opentrons_api'
      path: string
      sha256: string
      generator_version: string
    }>
  }> {
    return request(`/execution-plans/${encodeURIComponent(executionPlanId)}/emit`, {
      method: 'POST',
      body: JSON.stringify({
        targetPlatform,
        ...(options?.assistEmitter ? { assistEmitter: options.assistEmitter } : {}),
      }),
    })
  },

  getRobotPlanArtifactUrl(
    robotPlanId: string,
    role?: string
  ): string {
    const query = role ? `?role=${encodeURIComponent(role)}` : ''
    return `${API_BASE}/robot-plans/${encodeURIComponent(robotPlanId)}/artifact${query}`
  },

  async saveExecutionPlan(
    executionPlanRecordId: string | null,
    payload: Record<string, unknown>
  ): Promise<WriteResponse> {
    const schemaId = 'https://computable-lab.com/schema/computable-lab/execution-plan.schema.yaml'
    if (executionPlanRecordId) {
      try {
        return await request<WriteResponse>(`/records/${encodeURIComponent(executionPlanRecordId)}`, {
          method: 'PUT',
          body: JSON.stringify({ payload }),
        })
      } catch (error) {
        // Upsert behavior: new plan IDs are user-editable and may not exist yet.
        // If update misses, create with the same payload/recordId.
        if (ApiError.isApiError(error) && error.status === 404) {
          return request<WriteResponse>('/records', {
            method: 'POST',
            body: JSON.stringify({ schemaId, payload }),
          })
        }
        throw error
      }
    }
    return request<WriteResponse>('/records', {
      method: 'POST',
      body: JSON.stringify({ schemaId, payload }),
    })
  },

  async listExecutionEnvironments(limit: number = 200): Promise<RecordEnvelope[]> {
    const schemaId = encodeURIComponent('https://computable-lab.com/schema/computable-lab/execution-environment.schema.yaml')
    const response = await request<RecordsResponse>(`/records?schemaId=${schemaId}&limit=${limit}`)
    return response.records
  },

  async saveExecutionEnvironment(
    executionEnvironmentRecordId: string | null,
    payload: Record<string, unknown>
  ): Promise<WriteResponse> {
    const schemaId = 'https://computable-lab.com/schema/computable-lab/execution-environment.schema.yaml'
    if (executionEnvironmentRecordId) {
      try {
        return await request<WriteResponse>(`/records/${encodeURIComponent(executionEnvironmentRecordId)}`, {
          method: 'PUT',
          body: JSON.stringify({ payload }),
        })
      } catch (error) {
        if (ApiError.isApiError(error) && error.status === 404) {
          return request<WriteResponse>('/records', {
            method: 'POST',
            body: JSON.stringify({ schemaId, payload }),
          })
        }
        throw error
      }
    }
    return request<WriteResponse>('/records', {
      method: 'POST',
      body: JSON.stringify({ schemaId, payload }),
    })
  },

  async listExecutionPlans(limit: number = 200): Promise<RecordEnvelope[]> {
    const schemaId = encodeURIComponent('https://computable-lab.com/schema/computable-lab/execution-plan.schema.yaml')
    const response = await request<RecordsResponse>(`/records?schemaId=${schemaId}&limit=${limit}`)
    return response.records
  },

  async createPlannedRun(body: {
    title: string
    sourceType: 'protocol' | 'event-graph' | 'local-protocol'
    sourceRef: { kind: 'record'; id: string; type?: string }
    bindings?: Record<string, unknown>
  }): Promise<{ success: boolean; recordId?: string }> {
    return request('/planned-runs', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  // ── Scientist-intent one-shot localization (chat-first) ────────────────
  /** POST /intent/compile-from-prompt — branch-ask or one-shot compile.
   *
   * W2-8 A5 (C leg, gate A5c root cause 2): the server's 422 NEEDS_CLARIFICATION
   * body DELIBERATELY holds {clarifications, localMacro, terminalArtifacts}
   * (OQ4(a): "held so the client folds answers into the parseable macro"), but
   * the shared request() throws on any non-2xx and ApiError carries no parsed
   * body — so the held bundle was discarded and the UI dead-ended. THIS method
   * (and only this method) narrow-catches the 422 and, when the body carries a
   * parseable held macro + terminalArtifacts, returns it as a discriminated
   * `{ held: true }` result. A 422 WITHOUT a held macro — and every other
   * status/method — keeps the existing throw behavior byte-identical.
   */
  async intentCompileFromPrompt(body: {
    protocolText: string
    sourceProtocolId?: string
    answers?: Record<string, string>
  }): Promise<{
    held?: undefined
    needsAnswers?: boolean
    axes?: Array<{ axisId: string; question: string; choices: Array<{ value: string; label: string }> }>
    outcome?: string
    terminalArtifacts?: Record<string, unknown>
    localMacro?: { intentId?: string; actions?: unknown[]; [key: string]: unknown }
    clarifications?: Array<Record<string, unknown>>
  } | {
    held: true
    error: 'NEEDS_CLARIFICATION'
    outcome: 'needs-clarification'
    clarifications: Array<Record<string, unknown>>
    localMacro: { intentId?: string; actions?: unknown[]; [key: string]: unknown }
    terminalArtifacts: Record<string, unknown>
  }> {
    // Self-contained fetch for THIS route only (the held 422 body cannot be
    // recovered from a thrown ApiError — fromResponse consumes the Response).
    // The mechanics mirror request() exactly: same URL build, same identity
    // headers, same ApiError.fromResponse message-building, same NetworkError
    // mapping. The single difference: a 422 whose body carries the held macro
    // resolves to the discriminated bundle instead of throwing.
    const path = '/intent/compile-from-prompt'
    const baseHeaders: Record<string, string> = { 'Content-Type': 'application/json' }
    const currentUserId = getCurrentUserId()
    if (currentUserId) baseHeaders['x-user-id'] = currentUserId
    const sessionToken = getSessionToken()
    if (sessionToken) baseHeaders['x-cl-session'] = sessionToken

    try {
      const response = await fetch(`${API_BASE}${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: baseHeaders,
      })

      if (!response.ok) {
        const parsed = (await response.json().catch(() => null)) as Record<string, unknown> | null
        const macro = parsed?.localMacro
        const artifacts = parsed?.terminalArtifacts
        if (
          response.status === 422
          && parsed?.error === 'NEEDS_CLARIFICATION'
          && typeof macro === 'object' && macro !== null && !Array.isArray(macro)
          && typeof artifacts === 'object' && artifacts !== null && !Array.isArray(artifacts)
        ) {
          return {
            held: true,
            error: 'NEEDS_CLARIFICATION',
            outcome: 'needs-clarification',
            clarifications: Array.isArray(parsed?.clarifications)
              ? parsed.clarifications as Array<Record<string, unknown>>
              : [],
            localMacro: macro as { intentId?: string; actions?: unknown[]; [key: string]: unknown },
            terminalArtifacts: artifacts as Record<string, unknown>,
          }
        }
        // No held macro: re-throw the SAME ApiError fromResponse would build.
        // The Response body is already consumed, so fromResponse reads the
        // parsed body back through a replay shim (identical message-building).
        throw await ApiError.fromResponse({
          status: response.status,
          statusText: response.statusText,
          json: async () => parsed,
        } as Response)
      }

      return await response.json() as {
        needsAnswers?: boolean
        axes?: Array<{ axisId: string; question: string; choices: Array<{ value: string; label: string }> }>
        outcome?: string
        terminalArtifacts?: Record<string, unknown>
        localMacro?: { intentId?: string; actions?: unknown[]; [key: string]: unknown }
        clarifications?: Array<Record<string, unknown>>
      }
    } catch (error) {
      if (ApiError.isApiError(error)) throw error
      if (error instanceof TypeError) {
        throw new NetworkError(`Failed to connect to server (${path}): ${error.message}`)
      }
      throw error
    }
  },

  /**
   * POST /intent/compile — compile a scientist-intent YAML document through
   * the deterministic compiler (SHORTHAND-CHAT: the chat panel's shorthand
   * edit-recompile rides this EXISTING route; the server re-parses with Ajv as
   * sole authority and recompiles — the client is render + POST only).
   *
   * SH-QB-1 (OQ1, orchestrator-adopted): ONE additive optional second
   * parameter — the editor's DECK plate summaries (the exact DeckLabwareSummary
   * mirror of the chat request's context.labwares element). The body key rides
   * ONLY when a non-empty array is provided (conditional spread — key ABSENT,
   * never `undefined`; exactOptionalPropertyTypes). Absent ⇒ the request is
   * byte-identical to the pre-change shape. The response type gains the
   * forwarded loud-failure channel (`clarifications`) beside the loose `outcome`.
   */
  async intentCompile(intentYaml: string, deckLabwares?: Array<{ labwareId: string; labwareType?: string; name?: string }>): Promise<{
    outcome?: string
    terminalArtifacts?: {
      events?: unknown[]
      gaps?: Array<{ message?: string } & Record<string, unknown>>
      [key: string]: unknown
    }
    clarifications?: Array<Record<string, unknown>>
  }> {
    return request('/intent/compile', {
      method: 'POST',
      body: JSON.stringify({
        intent: intentYaml,
        ...(deckLabwares && deckLabwares.length > 0 ? { deckLabwares } : {}),
      }),
    })
  },

  /** POST /intent/accept — persist an accepted local-protocol from a macro. */
  async intentAccept(body: {
    sourceProtocolId: string
    sourceTitle?: string
    title?: string
    localMacro: { intentId?: string; actions?: unknown[]; [key: string]: unknown }
    answers?: Record<string, string>
    links?: { studyId?: string; experimentId?: string; runId?: string }
  }): Promise<{ ok: boolean; recordId?: string; localProtocol?: Record<string, unknown> }> {
    return request('/intent/accept', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /** POST /intent/training-pair — whole accepted flow → corpus moat. */
  async intentTrainingPair(body: {
    userPrompt?: string
    thread?: Array<{ role: string; content: string }>
    sourceProtocolId?: string
    acceptedProtocolId?: string
    acceptedProtocolResult?: string
    localMacro?: { intentId?: string; actions?: unknown[]; [key: string]: unknown }
    /**
     * SHORTHAND-CORPUS WS1 (chat-Accept leg): the accepted shorthand as the
     * VERBATIM YAML string the panel shows — the client is render + POST only
     * (it never parses; the server decodes via parseYaml into the lift+Ajv
     * capture door).
     */
    shorthandYaml?: string
    acceptedGraph?: Record<string, unknown>
    confirmedAt?: string
  }): Promise<{ ok: boolean; entryId?: string; deduped?: boolean; error?: string }> {
    return request('/intent/training-pair', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async orchestrateExecution(body: {
    plannedRunId?: string
    robotPlanId?: string
    targetPlatform?: 'integra_assist' | 'opentrons_ot2' | 'opentrons_flex'
    parameters?: Record<string, unknown>
    dryRun?: boolean
  }): Promise<{
    success: boolean
    plannedRunId?: string
    robotPlanId?: string
    targetPlatform?: string
    normalizedParameters?: Record<string, unknown>
    executionRunId?: string
    logId?: string
    status?: 'queued' | 'completed' | 'error'
    taskId?: string
    dryRun?: boolean
  }> {
    return request('/execution/orchestrate', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  // === AI Material Endpoints ===

  async draftMaterialFromText(body: { prompt: string }): Promise<MaterialDraftResponse> {
    return request<MaterialDraftResponse>('/ai/draft-material', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async smartSearchMaterials(body: {
    query: string
    includeOntology?: boolean
    includeVendor?: boolean
  }): Promise<MaterialSmartSearchResponse> {
    return request<MaterialSmartSearchResponse>('/ai/search-materials', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async reviewMaterialComposition(body: { materialId: string }): Promise<MaterialCompositionReviewResponse> {
    return request<MaterialCompositionReviewResponse>('/ai/review-material-composition', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async checkMaterialDuplicate(body: { name: string; kind?: string }): Promise<MaterialDuplicateCheckResponse> {
    return request<MaterialDuplicateCheckResponse>('/ai/check-material-duplicate', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  // === Run-Centered Draft/Accept APIs ===

  async draftRunEventGraph(runId: string, body: { prompt: string; editorContext?: Record<string, unknown> }): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/event-graph/draft`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async acceptRunEventGraph(runId: string, body: { events: Array<Record<string, unknown>>; resolutions?: Record<string, string> }): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/event-graph/accept`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getRunMeaning(runId: string): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/meaning`)
  },

  async draftRunMeaning(runId: string, body: { prompt: string }): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/meaning/draft`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async acceptRunMeaning(runId: string, body: { changes: Array<{ changeType: string; record: Record<string, unknown> }> }): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/meaning/accept`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getRunReadouts(runId: string): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/readouts`)
  },

  async createRunResults(runId: string, body: { fileName?: string; fileRef?: string; suggestedParser?: string; measurementContextId?: string }): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/results`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getRunResults(runId: string): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/results`)
  },

  async approveRunResults(runId: string, jobId: string, body: { mappings: Record<string, unknown> }): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/results/${encodeURIComponent(jobId)}/approve`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async draftRunEvidence(runId: string, body: { prompt: string; measurementContextFilter?: string; literatureSourceIds?: string[] }): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/evidence/draft`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async acceptRunEvidence(runId: string, body: { records: Array<{ kind: 'claim' | 'assertion' | 'evidence'; record: Record<string, unknown> }> }): Promise<Record<string, unknown>> {
    return request(`/runs/${encodeURIComponent(runId)}/evidence/accept`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async getReadinessReport(plannedRunId: string): Promise<{
    plannedRunId: string
    overallStatus: 'ready' | 'warnings' | 'blocked'
    operator: {
      personId: string | null
      authorization: {
        status: string
        matchingAuthorizations: Array<{ id: string; status: string; expiresAt?: string }>
        trainingGaps: Array<{ trainingMaterialId: string; reason: string }>
      } | null
    }
    equipment: Array<{
      equipmentId: string
      name: string
      calibration: { status: string; dueAt: string | null; daysSinceLast: number | null }
    }>
    summary: { totalEquipment: number; calibrationIssues: number; authorizationIssues: number; trainingGaps: number }
  }> {
    const response = await request<{
      plannedRunId: string
      overallStatus: 'ready' | 'warnings' | 'blocked'
      operator: {
        personId: string | null
        authorization: {
          status: string
          matchingAuthorizations: Array<{ id: string; status: string; expiresAt?: string }>
          trainingGaps: Array<{ trainingMaterialId: string; reason: string }>
        } | null
      }
      equipment: Array<{
        equipmentId: string
        name: string
        calibration: { status: string; dueAt: string | null; daysSinceLast: number | null }
      }>
      summary: { totalEquipment: number; calibrationIssues: number; authorizationIssues: number; trainingGaps: number }
    }>(`/execution/readiness?plannedRunId=${encodeURIComponent(plannedRunId)}`)
    return response
  },

  /**
   * Get valid transitions for a record in a lifecycle.
   * Calls GET /lifecycle/:lifecycleId/transitions?recordId=:recordId
   * The server reads the record's current state from its payload.
   * Returns empty array if endpoint not available (404).
   */
  async getValidTransitions(
    recordId: string,
    lifecycleId: string,
    _actorId?: string
  ): Promise<{
    transitions: Array<{
      event: string
      targetState: string
      label: string
      role: string
      allowed: boolean
      /** QMS-1A: declarative guard facts from the lifecycle YAML (present only when the transition declares guards). */
      requires?: {
        signatureRequired: boolean
        signatureAction?: string
        /** YAML-declared human-readable signature meaning (21 CFR 11.50). */
        meaningStatement?: string
        differentPersonThan?: string
      }
    }>
  }> {
    const params = new URLSearchParams({ recordId })

    
    try {
      const response = await request<{
        transitions: Array<{
          event: string
          targetState: string
          label: string
          role: string
          allowed: boolean
          /** QMS-1A: declarative guard facts from the lifecycle YAML (present only when the transition declares guards). */
          requires?: {
            signatureRequired: boolean
            signatureAction?: string
            meaningStatement?: string
            differentPersonThan?: string
          }
        }>
      }>(`/lifecycle/${encodeURIComponent(lifecycleId)}/transitions?${params.toString()}`)
      return response
    } catch (error) {
      if (ApiError.isApiError(error) && error.status === 404) {
        return { transitions: [] }
      }
      throw error
    }
  },

  /**
   * QMS7-6 (OQ-1 ruling A): the lifecycle-scoped terminal-state facts.
   * Calls GET /lifecycle/:lifecycleId/transitions WITHOUT recordId and reads
   * the `terminalStates` field — the server's read-only echo of
   * engine.terminalStates(), i.e. the ids the lifecycle YAML declares
   * `terminal: true`. The client NEVER invents a terminal-state list: an
   * unavailable lifecycle (404) resolves to [] and consumers fail open (rows
   * stay visible). Typed accessor only — no policy lives here.
   */
  async getLifecycleTerminalStates(lifecycleId: string): Promise<string[]> {
    try {
      const response = await request<{ terminalStates?: string[] }>(
        `/lifecycle/${encodeURIComponent(lifecycleId)}/transitions`,
      )
      return response.terminalStates ?? []
    } catch (error) {
      if (ApiError.isApiError(error) && error.status === 404) {
        return []
      }
      throw error
    }
  },

  /**
   * L1-RECORD-LOCK-GUARD (LEG2a): lifecycle-scoped content-locked-state facts
   * (server echo of the lifecycle YAML); same endpoint + 404 -> [] as the
   * terminal-states accessor. Typed accessor only — no policy, no fallback.
   */
  async getLifecycleContentLockedStates(lifecycleId: string): Promise<string[]> {
    try {
      const response = await request<{ contentLockedStates?: string[] }>(
        `/lifecycle/${encodeURIComponent(lifecycleId)}/transitions`,
      )
      return response.contentLockedStates ?? []
    } catch (error) {
      if (ApiError.isApiError(error) && error.status === 404) {
        return []
      }
      throw error
    }
  },

  /**
   * Search records by query and kinds.
   * Calls POST /ai/search-records with { query, kinds }.
   * Returns combined local and web (Exa) search results.
   */
  async searchRecords(
    query: string,
    kinds: string[]
  ): Promise<{
    results: Array<{
      origin: 'local' | 'web'
      recordId?: string
      title: string
      snippet: string
      url?: string
      kind?: string
      schemaId?: string
    }>
    sources: string[]
  }> {
    return request('/ai/search-records', {
      method: 'POST',
      body: JSON.stringify({ query, kinds }),
    })
  },

  // === Procurement API ===

  /**
   * Generate a procurement manifest and draft budget for a planned run.
   * POSTs to /planned-runs/:id/procurement/draft
   */
  async generateProcurementDraft(plannedRunId: string): Promise<{
    success: boolean
    manifestId: string
    budgetId: string
    manifestRef: { kind: string; id: string; type: string }
    budgetRef: { kind: string; id: string; type: string }
    lineCount: number
  }> {
    return request(
      `/planned-runs/${encodeURIComponent(plannedRunId)}/procurement/draft`,
      { method: 'POST' },
    )
  },
  /**
   * Bootstrap a Protocol IDE session from an intake request.
   *
   * Accepts a validated intake payload (directiveText + exactly one source mode)
   * and creates a new protocol-ide-session record.
   *
   * Returns shell-ready session metadata for the IDE shell to route to.
   */
  async createProtocolIdeSession(payload: ProtocolIdeSessionCreatePayload): Promise<ProtocolIdeSessionCreateResult> {
    return request('/protocol-ide/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async createProtocolAuthoringSession(protocolId: string): Promise<ProtocolAuthoringSessionResult> {
    return request(`/protocols/${encodeURIComponent(protocolId)}/authoring-session`, {
      method: 'POST',
    })
  },

  async suggestProtocolStructure(protocolId: string): Promise<ProtocolStructureSuggestionResult> {
    return request(`/protocols/${encodeURIComponent(protocolId)}/suggest-structure`, {
      method: 'POST',
    })
  },

  async applyProtocolSuggestions(
    protocolId: string,
    body: {
      suggestions?: ProtocolStructureSuggestion[]
      acceptedSuggestions?: ProtocolStructureSuggestion[]
      acceptedSuggestionIds?: string[]
    },
  ): Promise<ProtocolApplySuggestionResult> {
    return request(`/protocols/${encodeURIComponent(protocolId)}/apply-suggestions`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  async listFoundryReviews(): Promise<FoundryReviewSummary[]> {
    const response = await request<{ success: true; reviews: FoundryReviewSummary[] }>('/protocol-ide/foundry/reviews')
    return response.reviews
  },

  async getFoundryStatus(): Promise<{ status: FoundryOperationalStatus; index: FoundryManifestIndex }> {
    const response = await request<{ success: true; status: FoundryOperationalStatus; index: FoundryManifestIndex }>('/protocol-ide/foundry/status')
    return {
      status: response.status,
      index: response.index,
    }
  },

  async getFoundryReviewContext(
    protocolId: string,
    variant: string,
  ): Promise<FoundryReviewContext> {
    const response = await request<{ success: true; context: FoundryReviewContext }>(
      `/protocol-ide/foundry/${encodeURIComponent(protocolId)}/${encodeURIComponent(variant)}/review-context`,
    )
    return response.context
  },

  async getFoundryEventGraph(
    protocolId: string,
    variant: string,
  ): Promise<{
    success: true
    events: unknown[]
    labwares: unknown[]
    deckPlacements: unknown[]
  }> {
    return request(
      `/protocol-ide/foundry/${encodeURIComponent(protocolId)}/${encodeURIComponent(variant)}/event-graph`,
    )
  },

  async *streamFoundryReviewChat(
    protocolId: string,
    variant: string,
    prompt: string,
    history: FoundryChatMessage[] = [],
    signal?: AbortSignal,
  ): AsyncGenerator<FoundryReviewChatEvent> {
    const response = await fetch(
      `${API_BASE}/protocol-ide/foundry/${encodeURIComponent(protocolId)}/${encodeURIComponent(variant)}/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, history }),
        ...(signal ? { signal } : {}),
      },
    )
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      yield { type: 'error', message: `Server ${response.status}: ${text || response.statusText}` }
      return
    }
    if (!response.body) {
      yield { type: 'error', message: 'No response body (streaming not supported)' }
      return
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n\n')
        buffer = parts.pop() || ''
        for (const part of parts) {
          const trimmed = part.trim()
          if (!trimmed.startsWith('data:')) continue
          const json = trimmed.replace(/^data:\s*/, '')
          try {
            yield JSON.parse(json) as FoundryReviewChatEvent
          } catch {
            // Malformed event — skip
          }
        }
      }
      if (buffer.trim().startsWith('data:')) {
        const json = buffer.trim().replace(/^data:\s*/, '')
        try {
          yield JSON.parse(json) as FoundryReviewChatEvent
        } catch { /* swallow */ }
      }
    } finally {
      reader.releaseLock()
    }
  },

  async synthesizeFoundrySpec(
    protocolId: string,
    variant: string,
    humanInstruction?: string,
  ): Promise<{
    success: true
    status: 'queued' | 'blocked'
    queuePath?: string
    markdownPath?: string
    patchSpecPath?: string
    adoptionPath?: string
    reviewPath: string
  }> {
    return request(`/protocol-ide/foundry/${encodeURIComponent(protocolId)}/${encodeURIComponent(variant)}/synthesize-spec`, {
      method: 'POST',
      body: JSON.stringify({ humanInstruction }),
    })
  },

  async *streamFoundryInnerLoop(
    protocolId: string,
    variant: string,
    prompt: string,
    options?: { runCritic?: boolean; signal?: AbortSignal },
  ): AsyncGenerator<FoundryInnerLoopEvent> {
    const response = await fetch(
      `${API_BASE}/protocol-ide/foundry/${encodeURIComponent(protocolId)}/${encodeURIComponent(variant)}/inner-loop`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, runCritic: Boolean(options?.runCritic) }),
        ...(options?.signal ? { signal: options.signal } : {}),
      },
    )
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      yield { type: 'error', message: `Server ${response.status}: ${text || response.statusText}` }
      return
    }
    if (!response.body) {
      yield { type: 'error', message: 'No response body (streaming not supported)' }
      return
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n\n')
        buffer = parts.pop() || ''
        for (const part of parts) {
          const trimmed = part.trim()
          if (!trimmed.startsWith('data:')) continue
          const json = trimmed.replace(/^data:\s*/, '')
          try {
            yield JSON.parse(json) as FoundryInnerLoopEvent
          } catch {
            // skip malformed
          }
        }
      }
      if (buffer.trim().startsWith('data:')) {
        const json = buffer.trim().replace(/^data:\s*/, '')
        try {
          yield JSON.parse(json) as FoundryInnerLoopEvent
        } catch { /* swallow */ }
      }
    } finally {
      reader.releaseLock()
    }
  },

  async promoteFoundryDraftSpec(
    protocolId: string,
    variant: string,
    draftId: string,
  ): Promise<{
    success: true
    status: 'queued'
    queuePath: string
    patchSpecPath: string
    adoptionPath: string
    reviewPath: string
  }> {
    return request(`/protocol-ide/foundry/${encodeURIComponent(protocolId)}/${encodeURIComponent(variant)}/promote-draft`, {
      method: 'POST',
      body: JSON.stringify({ draftId }),
    })
  },

  async rejectFoundryReview(
    protocolId: string,
    variant: string,
    options?: { reason?: string; reasonClass?: FoundryRejectionReasonClass },
  ): Promise<{
    success: true
    status: 'rejected'
    reviewPath: string
    rejectedAt: string
    reason: string
    reasonClass: FoundryRejectionReasonClass
  }> {
    return request(`/protocol-ide/foundry/${encodeURIComponent(protocolId)}/${encodeURIComponent(variant)}/reject`, {
      method: 'POST',
      body: JSON.stringify({
        ...(options?.reason !== undefined ? { reason: options.reason } : {}),
        ...(options?.reasonClass !== undefined ? { reasonClass: options.reasonClass } : {}),
      }),
    })
  },

  async reopenFoundryReview(
    protocolId: string,
    variant: string,
    reason?: string,
  ): Promise<{ success: true; status: 'reviewing'; reviewPath: string; reopenedAt: string; reason: string }> {
    return request(`/protocol-ide/foundry/${encodeURIComponent(protocolId)}/${encodeURIComponent(variant)}/reopen`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
  },

  /** List decision trees (newest first); optionally filtered by source document. */
  async listIntakeTrees(documentId?: string): Promise<IntakeTreeSummary[]> {
    const qs = documentId ? `?documentId=${encodeURIComponent(documentId)}` : ''
    const response = await request<{ success: true; trees: IntakeTreeSummary[] }>(`/protocol-ide/intake/trees${qs}`)
    return response.trees
  },

  /** One tree with its axes, scale axis, and every subgraph proposal. */
  async getIntakeTree(treeId: string): Promise<IntakeTreeDetailResponse> {
    const response = await request<{ success: true } & IntakeTreeDetailResponse>(
      `/protocol-ide/intake/trees/${encodeURIComponent(treeId)}`,
    )
    return { tree: response.tree, proposals: response.proposals }
  },

  /**
   * The intake review read model for a vendor-PDF artifact: which questions the
   * document asks (its tree) and every branch realization under it. Returns
   * `null` when no tree is attributable to this artifact — a gap the caller
   * must show, never a reason to borrow another document's questions.
   */
  async getIntakeReview(artifactId: string): Promise<IntakeReviewDetailResponse | null> {
    try {
      const response = await request<{ success: true } & IntakeReviewDetailResponse>(
        `/protocol-ide/intake/review/${encodeURIComponent(artifactId)}`,
      )
      return {
        matchVia: response.matchVia,
        artifact: response.artifact,
        candidate: response.candidate ?? null,
        tree: response.tree,
        proposals: response.proposals,
      }
    } catch (err) {
      if (ApiError.isApiError(err) && err.status === 404) return null
      throw err
    }
  },

  /**
   * Build ONE branch realization for the reviewer's answers.
   *
   * The eager pass caps the branch product, so a combination outside the cap
   * has no proposal; this drafts that single branch on demand.
   */
  async realizeIntakeBranch(
    treeRecordId: string,
    body: { choices: Record<string, string>; scaleLevel?: string },
  ): Promise<{ proposalRecordIds: string[]; eventGraphRecordIds: string[] }> {
    return request<{ success: true; proposalRecordIds: string[]; eventGraphRecordIds: string[] }>(
      `/protocol-ide/intake/trees/${encodeURIComponent(treeRecordId)}/realize`,
      { method: 'POST', body: JSON.stringify(body) },
    )
  },

  /** Attach a reviewer redraft instruction to one subgraph proposal. */
  async setIntakeProposalPrompt(proposalId: string, prompt: string): Promise<IntakeProposal> {
    const response = await request<{ success: true; proposal: IntakeProposal }>(
      `/protocol-ide/intake/proposals/${encodeURIComponent(proposalId)}/prompt`,
      { method: 'POST', body: JSON.stringify({ prompt }) },
    )
    return response.proposal
  },

  /** Re-draft one subgraph proposal (consumes its reviewPrompt; revision+1). */
  async redraftIntakeProposal(proposalId: string): Promise<{ success: true; documentId: string; proposalRecordIds: string[]; eventGraphRecordIds: string[] }> {
    return request(`/protocol-ide/intake/proposals/${encodeURIComponent(proposalId)}/redraft`, {
      method: 'POST',
    })
  },

  /**
   * VPDF-3 (D5): run the real intake runner for ONE document — re-derive its
   * stored decision trees from the persisted candidate artifact (no LLM).
   * POST /protocol-ide/intake/refresh. The documentId is the key the intake
   * service reads the candidate artifact under (the vendorProtocolCandidateRef
   * id when the VPDF names one — the probe-pinned OQ-3 rule).
   *
   * A derivation refusal answers 422 with the runner's diagnostics[] — NOT the
   * generic error/message fields — so this call surfaces the body itself and
   * re-raises the refusal message VERBATIM (friction-first honesty).
   */
  async refreshIntakeTrees(documentId: string): Promise<{ success: true; documentId: string; treeRecordId: string; proposalRecordIds: string[]; eventGraphRecordIds: string[] }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const currentUserId = getCurrentUserId()
    if (currentUserId) headers['x-user-id'] = currentUserId
    const sessionToken = getSessionToken()
    if (sessionToken) headers['x-cl-session'] = sessionToken
    const response = await fetch(`${API_BASE}/protocol-ide/intake/refresh`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ documentId }),
    })
    const payload = await response.json().catch(() => null) as Record<string, unknown> | null
    if (!response.ok) {
      const diagnostics = Array.isArray(payload?.diagnostics)
        ? (payload.diagnostics as Array<Record<string, unknown>>)
        : []
      const refusal = diagnostics
        .filter((d) => d?.severity === 'error')
        .map((d) => String(d.message ?? d.code ?? ''))
        .filter(Boolean)
        .join('; ')
      throw new ApiError({
        status: response.status,
        code: typeof payload?.error === 'string' ? payload.error : `HTTP_${response.status}`,
        message: refusal || response.statusText || 'Intake refresh failed',
      })
    }
    return payload as unknown as { success: true; documentId: string; treeRecordId: string; proposalRecordIds: string[]; eventGraphRecordIds: string[] }
  },

  /**
   * Create a Protocol IDE session and stream per-phase progress as SSE.
   * Returns an async generator of progress events; consumers update UI per
   * event and pick the final 'done' event for navigation.
   */
  async *createProtocolIdeSessionStream(
    payload: ProtocolIdeSessionCreatePayload,
    signal?: AbortSignal,
  ): AsyncGenerator<ProtocolIdeStreamEvent> {
    const response = await fetch(`${API_BASE}/protocol-ide/sessions/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    })
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      yield { type: 'error', message: `Server ${response.status}: ${text || response.statusText}` }
      return
    }
    if (!response.body) {
      yield { type: 'error', message: 'No response body (streaming not supported)' }
      return
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n\n')
        buffer = parts.pop() || ''
        for (const part of parts) {
          const trimmed = part.trim()
          if (!trimmed.startsWith('data:')) continue
          const json = trimmed.replace(/^data:\s*/, '')
          try {
            yield JSON.parse(json)
          } catch {
            // Malformed event — skip
          }
        }
      }
      if (buffer.trim().startsWith('data:')) {
        const json = buffer.trim().replace(/^data:\s*/, '')
        try {
          yield JSON.parse(json)
        } catch { /* swallow */ }
      }
    } finally {
      reader.releaseLock()
    }
  },

  /**
   * Fetch overlay summaries (deck, tools, reagents, budget) for a session.
   *
   * Returns null summaries when the session has no projection yet or when
   * terminal artifacts are not yet persisted.
   */
  async getProtocolIdeOverlaySummaries(
    sessionId: string,
  ): Promise<{
    success: true
    deck: DeckSummary | null
    tools: ToolsSummary | null
    reagents: ReagentsSummary | null
    budget: BudgetSummary | null
  }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/overlay-summaries`)
  },

  /**
   * Get event-graph data (events, labwares, deck placements) for a session.
   * Calls GET /protocol-ide/sessions/:sessionId/event-graph
   */
  async getProtocolIdeEventGraph(
    sessionId: string,
  ): Promise<{
    success: true
    events: unknown[]
    labwares: unknown[]
    deckPlacements: unknown[]
  }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/event-graph`)
  },

  /**
   * List enabled curated vendors.
   * Calls GET /protocol-ide/curated-vendors
   */
  async listCuratedVendors(): Promise<Array<{ vendor: string; label: string }>> {
    const response = await request<{ success: true; vendors: Array<{ vendor: string; label: string }> }>('/protocol-ide/curated-vendors')
    return response.vendors
  },

  /**
   * Draft or re-draft the Protocol IDE event graph, carrying any batched
   * clarification answers into the next AI draft round.
   * Calls POST /protocol-ide/sessions/:id/draft-graph
   */
  async draftProtocolIdeGraph(
    sessionId: string,
    body: {
      directiveText?: string
      clarificationAnswers?: import('../../types/ai').AiClarificationAnswer[]
      resetClarifications?: boolean
      enableThinking?: boolean
    },
  ): Promise<{
    success: true
    status: 'projected' | 'projection_failed'
    eventGraphRef: { kind: 'record'; id: string; type: 'event-graph' } | null
    eventGraphData: { recordId: string | null; events: unknown[]; labwares: unknown[]; deckPlacements: unknown[]; eventCount: number }
    clarificationRequests: import('../../types/ai').AiClarificationRequest[]
    diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; code: string; message: string }>
    draftIteration: number
  }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/draft-graph`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /**
   * Re-run the projection for a Protocol IDE session.
   * Calls POST /protocol-ide/sessions/:id/rerun
   */
  async rerunProtocolIdeSession(
    sessionId: string,
    body: { directiveText?: string },
  ): Promise<{ success: true; graphReviewRef: string | null }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/rerun`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /**
   * Submit a feedback comment for a Protocol IDE session.
   * Calls POST /protocol-ide/sessions/:id/feedback
   */
  async submitProtocolIdeFeedback(
    sessionId: string,
    body: {
      body: string
      anchors?: Array<
        | { kind: 'node'; semanticKey: string; instanceId?: string; snapshot?: Record<string, unknown> }
        | { kind: 'source'; documentRef: string; page: number; region?: { x: number; y: number; width: number; height: number } }
        | { kind: 'phase'; phaseId: string }
      >
    },
  ): Promise<{ success: true; feedbackId: string; rollingSummary: { summary: string; updatedAt: string; commentCount: number } }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/feedback`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  /**
   * Generate issue cards for a Protocol IDE session.
   * Calls POST /protocol-ide/sessions/:id/generate-issue-cards
   */
  async generateProtocolIdeIssueCards(
    sessionId: string,
  ): Promise<{ success: true; cards: Array<{ id: string; title: string; body: string; origin: string; evidenceCitations: Array<{ evidenceRef: string; description: string; sourceLocation?: string }> }> }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/generate-issue-cards`, {
      method: 'POST',
    })
  },

  /**
   * Get the rolling issue summary for a Protocol IDE session.
   * Calls GET /protocol-ide/sessions/:id/rolling-summary
   */
  async getProtocolIdeRollingSummary(
    sessionId: string,
  ): Promise<{ success: true; summary: string; updatedAt: string; commentCount: number }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/rolling-summary`)
  },

  /**
   * Get issue cards for a Protocol IDE session.
   * Calls GET /protocol-ide/sessions/:id/issue-cards
   */
  async getProtocolIdeIssueCards(
    sessionId: string,
  ): Promise<{ success: true; cards: Array<{ id: string; title: string; body: string; origin: string; evidenceCitations: Array<{ evidenceRef: string; description: string; sourceLocation?: string }> }> }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/issue-cards`)
  },

  // === Prompt Template API ===

  /**
   * Get a prompt template by id.
   * Calls GET /prompt-templates/:id
   */
  async getPromptTemplate(id: string): Promise<{
    success: true
    id: string
    prompt_kind: string
    description: string
    content_format: 'markdown' | 'plain'
    content: string
    variables: Array<{ name: string; type: string; description: string }>
  }> {
    return request(`/prompt-templates/${encodeURIComponent(id)}`)
  },

  /**
   * Get a single ontology term by id.
   * Calls GET /ontology-terms/lookup?id=<encoded>
   */
  async getOntologyTerm(id: string): Promise<{ success: true; term: { kind: string; id: string; source: string; label: string; definition?: string; synonyms?: string[]; parents?: string[]; meta?: Record<string, unknown> } }> {
    return request(`/ontology-terms/lookup?id=${encodeURIComponent(id)}`)
  },

  /**
   * List the compound-class registry (GET /compound-classes).
   * L2-GC-PEAK-NAMING-1 (u4surface): the /registry "Compounds" tab's data
   * source. Each candidate's compoundId is a controlled ontology id resolved
   * per-candidate through getOntologyTerm above.
   */
  async getCompoundClasses(): Promise<{
    classes: Array<GcCompoundClass>
    diagnostics?: string[]
  }> {
    return request('/compound-classes')
  },

  /**
   * List the GC-FID standard libraries declared in the compound-class registry
   * (`gcLibrary: true`). The composition, fraction basis, unavailable
   * components and elution-order assumption are ALL declared data — nothing is
   * inferred from a filename or a line order here.
   */
  async getGcCompoundLibraries(): Promise<{ libraries: GcCompoundClass[]; diagnostics?: string[] }> {
    const result = await this.getCompoundClasses()
    const libraries = (result.classes ?? []).filter((entry) => entry.gcLibrary === true)
    return { libraries, ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}) }
  },

  /**
   * Get a verb-action mapping by verb name.
   * Calls GET /verb-action-map/lookup?verb=<encoded>
   */
  async getVerbActionMapping(verb: string): Promise<{ success: true; mapping: { verb: string; exact_id?: string; obi_id?: string; notes?: string } }> {
    return request(`/verb-action-map/lookup?verb=${encodeURIComponent(verb)}`)
  },

  // === Protocol IDE Lab Context (spec-028) ===

  /**
   * Set manual lab context overrides for a session.
   * Calls POST /protocol-ide/sessions/:sessionId/lab-context-override
   */
  async setProtocolIdeLabContextOverride(
    sessionId: string,
    overrides: { labwareKind?: string; plateCount?: number; sampleCount?: number },
  ): Promise<{ success: true }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/lab-context-override`, {
      method: 'POST',
      body: JSON.stringify(overrides),
    })
  },

  /**
   * Select an extraction variant during the candidate-review step.
   * Calls POST /protocol-ide/sessions/:sessionId/select-variant
   * @returns { success: true }
   */
  async selectProtocolIdeVariant(
    sessionId: string,
    variantIndex: number,
  ): Promise<{ success: true }> {
    return request(`/protocol-ide/sessions/${encodeURIComponent(sessionId)}/select-variant`, {
      method: 'POST',
      body: JSON.stringify({ variantIndex }),
    })
  },

  // === Protocol context and actions ===

  async getProtocolContext(query: { studyId?: string; experimentId?: string; runId?: string; q?: string }): Promise<ProtocolContextResponse> {
    const params = new URLSearchParams()
    if (query.studyId) params.set('studyId', query.studyId)
    if (query.experimentId) params.set('experimentId', query.experimentId)
    if (query.runId) params.set('runId', query.runId)
    if (query.q && query.q.trim()) params.set('q', query.q.trim())
    const suffix = params.toString()
    return request<ProtocolContextResponse>(`/protocol-context${suffix ? `?${suffix}` : ''}`)
  },

  async attachRunProtocol(runId: string, protocolId: string): Promise<{success:boolean; protocolRefs:string[]}> {
    return request(`/runs/${encodeURIComponent(runId)}/protocols`,{method:'POST',body:JSON.stringify({protocolId})})
  },

  async useProtocolInRun(payload: {
    protocolId: string
    runId: string
    studyId?: string
    experimentId?: string
    title?: string
    replace?: boolean
  }): Promise<UseProtocolInRunResponse> {
    return request<UseProtocolInRunResponse>('/protocol-actions/use-in-run', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async specializeProtocolForExperiment(payload: {
    protocolId: string
    studyId: string
    experimentId: string
    title?: string
  }): Promise<{ success: true; record: RecordEnvelope }> {
    return request<{ success: true; record: RecordEnvelope }>('/protocol-actions/specialize-for-experiment', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async promoteRunMethodToProjectTemplate(payload: {
    runId?: string
    plannedRunId?: string
    eventGraphId?: string
    studyId?: string
    title?: string
  }): Promise<{ success: true; record: RecordEnvelope }> {
    return request<{ success: true; record: RecordEnvelope }>('/protocol-actions/promote-to-project-template', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  /**
   * Commit a protocol step's REALIZATION (concept → realization): mints an
   * event-graph from the concrete events/labwares and points the step's
   * subGraphRef at it. Returns the new realization ref.
   */
  async patchStepSubgraph(payload: {
    protocolId: string
    stepId: string
    events: Record<string, unknown>[]
    labwares: Record<string, unknown>[]
    equipments?: Record<string, unknown>[]
  }): Promise<{ subGraphRef: { kind: 'record'; type: 'event-graph'; id: string }; realizationId: string; localProtocolId?: string; localProtocolRevisionRef?: { kind: string; id: string } }> {
    return request(`/protocols/${encodeURIComponent(payload.protocolId)}/steps/${encodeURIComponent(payload.stepId)}/subgraph`, {
      method: 'POST',
      body: JSON.stringify({
        events: payload.events,
        labwares: payload.labwares,
        ...(payload.equipments ? { equipments: payload.equipments } : {}),
      }),
    })
  },

  // Localize a step by REFERENCE: point the step's subGraphRef at an existing
  // protocol/local-protocol that realizes it (the riff's "use our cell culture"
  // answer, rather than hand-building an event graph). Reuses PATCH step.
  async patchStepRef(payload: {
    protocolId: string
    stepId: string
    ref: { kind: 'record'; type: 'protocol' | 'local-protocol'; id: string }
  }): Promise<{ step: Record<string, unknown> }> {
    return request(`/protocols/${encodeURIComponent(payload.protocolId)}/steps/${encodeURIComponent(payload.stepId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ subGraphRef: payload.ref }),
    })
  },

  // === Plan execution (spec-034) ===

  /**
   * Create a planned-run draft from a local-protocol.
   * Calls POST /runs/from-local-protocol
   * @returns { plannedRunId, state }
   */
  async createPlannedRunFromLocalProtocol(
    localProtocolRef: string,
    options?: { title?: string; studyId?: string; experimentId?: string; runId?: string },
  ): Promise<{ plannedRunId: string; state: string }> {
    return request('/runs/from-local-protocol', {
      method: 'POST',
      body: JSON.stringify({ localProtocolRef, ...(options ?? {}) }),
    })
  },

  // === Binding mode (spec-035) ===

  /**
   * Update bindings on a planned-run.
   * Calls POST /runs/:id/bindings
   * @param plannedRunId - The planned-run record ID
   * @param bindings - Labware, material, and deck platform bindings
   */
  async updatePlannedRunBindings(
    plannedRunId: string,
    bindings: {
      labware?: Array<{ roleId: string; labwareInstanceRef: string }>
      materials?: Array<{ roleId: string; materialInstanceRef: string }>
      deckPlatformId?: string
    },
  ): Promise<{ success: true }> {
    return request(`/runs/${encodeURIComponent(plannedRunId)}/bindings`, {
      method: 'POST',
      body: JSON.stringify(bindings),
    })
  },

  /**
   * Build a plan graph from the planned-run's attached protocol + bindings.
   * Calls POST /runs/:id/plan-graph
   * @returns { success: true, graphId, reused? } — throws ApiError on non-2xx.
   */
  async buildPlanGraph(plannedRunId: string): Promise<{ success: true; graphId: string; reused?: boolean }> {
    return request(`/runs/${encodeURIComponent(plannedRunId)}/plan-graph`, {
      method: 'POST',
    })
  },

  /**
   * Read-only role-binding proposals for a planned-run: one entry per declared
   * role with its candidate(s). Never writes — a single candidate is PROPOSED,
   * not bound. 404 when the run is absent or has no attached protocol.
   */
  async getRoleBindingProposals(runId: string): Promise<RoleBindingProposalsResponse> {
    return request<RoleBindingProposalsResponse>(
      `/runs/${encodeURIComponent(runId)}/role-binding-proposals`,
    )
  },

  // === Sample Map API ===

  /**
   * Set the sample-map (well-to-sample-label binding) on a planned-run.
   * Calls POST /runs/:id/sample-map
   *
   * @param plannedRunId - The planned-run record ID
   * @param body - Either { mode: 'implicit' } or { mode: 'csv'; entries: [{ wellId, sampleLabel }] }
   * @returns { success, mode, entryCount } on success
   */
  async setPlannedRunSampleMap(
    plannedRunId: string,
    body:
      | { mode: 'implicit' }
      | { mode: 'csv'; entries: Array<{ wellId: string; sampleLabel: string }> },
  ): Promise<{ success: true; mode: string; entryCount: number }> {
    return request(`/runs/${encodeURIComponent(plannedRunId)}/sample-map`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  // === Compile API ===

  /**
   * Compile a planned-run: run the run-plan-compile pipeline.
   * Calls POST /runs/:id/compile
   *
   * @param plannedRunId - The planned-run record ID
   * @returns { status, diagnostics, eventGraphRef } on success
   */
  async compileRunPlan(plannedRunId: string): Promise<{
    status: string
    diagnostics: Array<{
      severity: string
      code: string
      message: string
      pass_id: string
      details?: Record<string, unknown>
    }>
    eventGraphRef?: string
  }> {
    return request(`/runs/${encodeURIComponent(plannedRunId)}/compile`, {
      method: 'POST',
    })
  },

  // === Artifact Blobs ===

  /**
   * Construct the URL for an artifact's binary content. Returned as a plain
   * string so it can be handed directly to pdfjs's `getDocument()`,
   * `<img src>`, etc. — the server streams the file at this URL.
   */
  artifactBlobUrl(studyId: string, artifactId: string): string {
    return `${API_BASE}/studies/${encodeURIComponent(studyId)}/artifacts/${encodeURIComponent(artifactId)}/blob`
  },

  /** POST the merged semantic pass over a CAN-* vendor-protocol-candidate (NOT the VPDF-* route id); lands an extraction-draft. */
  async semanticDraft(candidateRecordId: string): Promise<{ recordId: string; diagnostics: unknown }> {
    return request<{ recordId: string; diagnostics: unknown }>(`/extraction/vendor-candidates/${encodeURIComponent(candidateRecordId)}/semantic-draft`, { method: 'POST' })
  },

  /**
   * URL of a free-floating vendor-pdf's stored bytes. Unlike artifactBlobUrl
   * this is NOT study-scoped (ingested vendor PDFs have no studyId), so pdfjs
   * can fetch the PDF for the review surface's left pane.
   */
  vendorPdfBlobUrl(recordId: string): string {
    return `${API_BASE}/vendor-pdfs/${encodeURIComponent(recordId)}/pdf`
  },

  /**
   * URL of ONE kept page image of an image-kind vendor-pdf (DOCINGEST-B B3).
   * Same encodeURIComponent discipline as vendorPdfBlobUrl — the page number
   * is encoded too, so a crafted value can never ride the URL into a path.
   */
  vendorPdfPageUrl(recordId: string, pageNumber: number): string {
    return `${API_BASE}/vendor-pdfs/${encodeURIComponent(recordId)}/page/${encodeURIComponent(String(pageNumber))}`
  },

  // === Per-study Workspace State ===

  /**
   * Load the per-study workspace UI state (open viewer tabs, pane widths,
   * right-pane mode). Server returns a default state when the file is
   * missing — callers do not need to handle 404.
   */
  async loadWorkspace(studyId: string): Promise<{ state: WorkspaceStateApi }> {
    return request<{ state: WorkspaceStateApi }>(
      `/studies/${encodeURIComponent(studyId)}/workspace`,
    )
  },

  /**
   * Save the per-study workspace state. Last-writer-wins on the server;
   * the client throttles concurrent writes to 500ms debounced.
   */
  async saveWorkspace(
    studyId: string,
    state: WorkspaceStateApi,
  ): Promise<{ state: WorkspaceStateApi }> {
    return request<{ state: WorkspaceStateApi }>(
      `/studies/${encodeURIComponent(studyId)}/workspace`,
      {
        method: 'PUT',
        body: JSON.stringify(state),
      },
    )
  },

  /**
   * The thinking presets this deployment offers for an extraction (config is
   * the source; an empty list means none are declared).
   */
  async getExtractionOptions(): Promise<ExtractionOptions | null> {
    try {
      const response = await request<{ success: true } & ExtractionOptions>(
        '/protocol-builder/extract-options',
      )
      return {
        model: response.model ?? null,
        defaultThinkingLevel: response.defaultThinkingLevel ?? '',
        thinkingLevels: response.thinkingLevels ?? [],
      }
    } catch (err) {
      // No AI backend, or an older server: the picker simply does not render.
      if (ApiError.isApiError(err) && err.status === 503) return null
      throw err
    }
  },

  /**
   * Run a text extraction as a live event stream. `onEvent` fires per event as
   * it arrives; `signal` cancels the run (the server ends the stream).
   */
  async extractProtocolStream(
    body: { text: string; documentId?: string; vendor?: string; thinkingLevel?: string },
    handlers: { onEvent: (event: ExtractionStreamEvent) => void; signal?: AbortSignal },
  ): Promise<void> {
    const response = await fetch(`${API_BASE}/protocol-builder/extract-stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(getSessionToken() ? {} : {}) },
      body: JSON.stringify(body),
      ...(handlers.signal ? { signal: handlers.signal } : {}),
    })
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { message?: string; error?: string }
      throw new ApiError({
        status: response.status,
        code: detail.error ?? 'EXTRACT_STREAM_FAILED',
        message: detail.message ?? `Server returned ${response.status}`,
      })
    }
    if (!response.body) throw new ApiError({ status: 500, code: 'NO_STREAM', message: 'no response body' })

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const { events, rest } = parseSseBlocks(buffer)
      buffer = rest
      for (const event of events) {
        handlers.onEvent(event as ExtractionStreamEvent)
      }
    }
    // Anything left without a trailing blank line still counts.
    for (const event of parseSseBlocks(`${buffer}\n\n`).events) {
      handlers.onEvent(event as ExtractionStreamEvent)
    }
  },

  // === GC Baseline Correction ===

  /** GET /api/gc/baseline-methods — declared method registry. */
  async gcBaselineMethods(): Promise<Record<string, unknown>> {
    return request("/gc/baseline-methods")
  },

  /** POST /api/gc/baseline-preview — read-only baseline fit preview. */
  async gcBaselinePreview(input: Record<string, unknown>): Promise<{ success: boolean; fit?: Record<string, unknown>; code?: string; error?: string }> {
    return request("/gc/baseline-preview", {
      method: "POST",
      body: JSON.stringify(input),
    })
  },

  // ---------------------------------------------------------------------
  // Controls & QMS Plan 5 — deviation drafting + auditor packet export.
  // ---------------------------------------------------------------------

  /** POST /api/semantics/deviation-draft-preview — PURE preview (zero writes).
   *  Proposals stand on failed controls (EVD-* refutes / expired CAL-*); gaps
   *  stay gaps. `gated` is true when the active bundle denies drafting. */
  async previewDeviationDraft(
    input: DeviationDraftInputApi,
  ): Promise<DeviationDraftPreviewApi> {
    return request("/semantics/deviation-draft-preview", {
      method: "POST",
      body: JSON.stringify(input),
    })
  },

  /** POST /api/semantics/deviation-drafts/accept — explicit human ACCEPT of a
   *  previewed draft. Pass the SAME requestId the preview used so the card's
   *  draftId is the accepted record's id. Reject has no endpoint by design. */
  async acceptDeviationDraft(
    input: DeviationDraftInputApi & { edits?: DeviationDraftEditsApi; sourceVersions?: Record<string, string> },
  ): Promise<{ success: boolean; deviationId: string; created: boolean }> {
    return request("/semantics/deviation-drafts/accept", {
      method: "POST",
      body: JSON.stringify(input),
    })
  },

  /** GET /api/runs/:id/auditor-packet?format=yaml|markdown — read-only,
   *  one-click export. Returns the rendered text (never JSON). */
  async getAuditorPacket(runId: string, format: "yaml" | "markdown" = "yaml"): Promise<string> {
    const response = await fetchApi(`/runs/${encodeURIComponent(runId)}/auditor-packet?format=${format}`)
    if (!response.ok) throw await ApiError.fromResponse(response)
    return response.text()
  },
}

/** Wire types for the deviation-draft endpoints (mirror the server's
 *  DeviationDraft* interfaces; kept loose — the store is the authority). */
export interface DeviationDraftInputApi {
  evidenceId?: string
  calibrationId?: string
  runId?: string
  disposition?: "investigate" | "repeat-run" | "invalidate-result" | "accept-with-justification"
  suspectedCause?: string
  requestId?: string
}

export interface DeviationDraftEditsApi {
  summary?: string
  disposition?: "investigate" | "repeat-run" | "invalidate-result" | "accept-with-justification"
  suspectedCause?: string
  contextRef?: { kind: "record"; id: string; type: string }
}

export interface DeviationDraftProposalApi {
  sourceRecordId: string
  sourceKind: "evidence" | "calibration-record"
  draftId: string
  ready: boolean
  gaps: string[]
  payload: Record<string, unknown>
  sourceVersions: Record<string, string>
}

export interface DeviationDraftPreviewApi {
  gated: boolean
  gateReason?: string
  proposals: DeviationDraftProposalApi[]
}

/**
 * Wire-format workspace state — mirrors the server's `WorkspaceState`.
 * Kept loose here (no discriminated narrowing on tab kinds) because the
 * apiClient layer should be schema-agnostic; the strict shape lives in
 * `app/src/event-editor/workspace/types.ts`.
 */
export interface WorkspaceStateApi {
  // Phase 12 bumped the canonical version to 2. Accept either; the
  // server's parser migrates v1 → v2 on read.
  version: 1 | 2
  studyId: string
  tabs: Array<Record<string, unknown> & { id: string; kind: string; title: string }>
  activeTabId: string | null
  // 'browse' is the v1 spelling kept for back-compat with older clients
  // still posting v1. The server rewrites it to 'find' on parse.
  rightPaneMode: 'ai' | 'search' | 'browse' | 'find'
  rightPaneCollapsed: boolean
  paneWidths: { left: number; right: number }
}

/**
 * Generate a unique event graph ID.
 */
function generateEventGraphId(): string {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).substring(2, 6)
  return `EVG-${timestamp}-${random}`
}

export type ApiClient = typeof apiClient


// ============================================================================
// Extraction progress: the review tab's live view of a long extraction
// ============================================================================

/** A thinking preset this deployment offers for an extraction. */
export interface ExtractionThinkingLevel {
  id: string
  label: string
}

export interface ExtractionOptions {
  model: string | null
  defaultThinkingLevel: string
  thinkingLevels: ExtractionThinkingLevel[]
}

/** One SSE event from POST /protocol-builder/extract-stream. */
export type ExtractionStreamEvent =
  | { type: 'start'; model: string; chunks: number; characters: number; thinkingLevel: string; thinkingParams: Record<string, unknown> }
  | { type: 'stage'; index: number; total: number; message: string }
  | { type: 'reasoning'; index: number; text: string }
  | { type: 'content'; index: number; chars: number }
  | { type: 'progress'; index: number; elapsedMs: number; reasoningChars: number; contentChars: number }
  | { type: 'chunk-done'; index: number; parsed: boolean; steps: number; elapsedMs: number; preview?: string }
  | { type: 'done'; candidate: Record<string, unknown>; source: Record<string, unknown>; document: Record<string, unknown>; elapsedMs: number; candidateRecordId?: string }
  | { type: 'error'; message: string; index?: number }

/**
 * Parse complete SSE blocks out of a buffer, returning the events plus the
 * unparsed tail (a block may be cut mid-arrival by the network).
 * Pure — the streaming reader runs every fetch chunk through it.
 */
export function parseSseBlocks(buffer: string): { events: unknown[]; rest: string } {
  const parts = buffer.split('\n\n')
  const rest = parts.pop() ?? ''
  const events: unknown[] = []
  for (const part of parts) {
    const line = part
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('data:'))
    if (!line) continue
    const payload = line.slice('data:'.length).trim()
    if (!payload || payload === '[DONE]') continue
    try {
      events.push(JSON.parse(payload))
    } catch {
      // A malformed frame is dropped rather than killing the run; the stream
      // itself is the source of truth and the final event carries the result.
    }
  }
  return { events, rest }
}

// Attached to the existing client object (defined above) rather than declared
// again, so there is exactly one apiClient.
