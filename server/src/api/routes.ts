/**
 * Route configuration for the API.
 * 
 * This module registers all API routes on a Fastify instance.
 * Route handlers are thin wrappers with no schema-specific logic.
 */

import type { FastifyInstance } from 'fastify';
import type { RecordSearchHandlers } from './handlers/RecordSearchHandlers.js';
import type { RecordHandlers } from './handlers/RecordHandlers.js';
import type { SchemaHandlers } from './handlers/SchemaHandlers.js';
import type { ValidationHandlers } from './handlers/ValidationHandlers.js';
import type { UIHandlers } from './handlers/UIHandlers.js';
import type { GitHandlers } from './handlers/GitHandlers.js';
import type { TreeHandlers } from './handlers/TreeHandlers.js';
import type { LibraryHandlers } from './handlers/LibraryHandlers.js';
import type { OntologyHandlers } from './handlers/OntologyHandlers.js';
import type { ResolveHandlers } from './handlers/ResolveHandlers.js';
import type { VocabHandlers } from './handlers/VocabHandlers.js';
import type { AIHandlers } from './handlers/AIHandlers.js';
import { shorthandCancel } from './handlers/AIHandlers.js';
import type { EventEditorFixHandlers } from './handlers/EventEditorFixHandlers.js';
import type { ConfigHandlers } from './handlers/configHandlers.js';
import type { ChatHandlers } from './handlers/ChatHandlers.js';
import type { IdentityHandlers } from './handlers/IdentityHandlers.js';
import type { AuthHandlers } from './handlers/AuthHandlers.js';
import type { MetaHandlers } from './handlers/metaHandlers.js';
import type { ProtocolHandlers } from './handlers/ProtocolHandlers.js';
import type { ComponentHandlers } from './handlers/ComponentHandlers.js';
import type { ExecutionHandlers } from './handlers/ExecutionHandlers.js';
import type { MeasurementHandlers } from './handlers/MeasurementHandlers.js';
import type { BiosourceHandlers } from './handlers/BiosourceHandlers.js';
import type { KnowledgeAIHandlers } from './handlers/KnowledgeAIHandlers.js';
import type { TagHandlers } from './handlers/TagHandlers.js';
import type { MaterialPrepHandlers } from './handlers/MaterialPrepHandlers.js';
import type { MaterialLifecycleHandlers } from './handlers/MaterialLifecycleHandlers.js';
import type { MaterialProfileHandlers } from './handlers/MaterialProfileHandlers.js';
import type { InventoryShelfHandlers } from './handlers/InventoryShelfHandlers.js';
import type { EquipmentHandlers } from './handlers/EquipmentHandlers.js';
import type { VendorExaHandlers } from './handlers/VendorExaHandlers.js';
import type { ExtractProtocolHandlers } from './handlers/ExtractProtocolHandler.js';
import type { ProtocolBuilderHandlers } from './handlers/ProtocolBuilderHandlers.js';
import type { CheckinHandlers } from './handlers/CheckinHandlers.js';
import type { PlatformHandlers } from './handlers/PlatformHandlers.js';
import type { LabSettingsHandlers } from './handlers/LabSettingsHandlers.js';
import type { OwnershipPolicyHandlers } from './handlers/OwnershipPolicyHandlers.js';
import type { PermissionsHandlers } from './handlers/PermissionsHandlers.js';
import type { LifecycleHandlers } from './handlers/LifecycleHandlers.js';
import type { SignatureHandlers } from './handlers/SignatureHandlers.js';
import type { VendorSearchHandlers } from './handlers/VendorSearchHandlers.js';
import type { VendorDocumentHandlers } from './handlers/VendorDocumentHandlers.js';
import type { ChemistryHandlers } from './handlers/ChemistryHandlers.js';
import type { SpecSheetHandlers } from './handlers/SpecSheetHandlers.js';
import type { IngestionHandlers } from './handlers/IngestionHandlers.js';
import type { IngestionAIHandlers } from './handlers/IngestionAIHandlers.js';
import type { AiIngestionHandlers } from './handlers/AiIngestionHandlers.js';
import type { HumanStepsHandlers } from './handlers/HumanStepsHandlers.js';
import type { ExtractHandlers } from './handlers/ExtractHandlers.js';
import type { MaterialAIHandlers } from './handlers/MaterialAIHandlers.js';
import type { SemanticsHandlers } from './handlers/SemanticsHandlers.js';
import type { RunWorkspaceHandlers } from './handlers/RunWorkspaceHandlers.js';
import type { RunSheetHandlers } from './handlers/RunSheetHandlers.js';
import type { RunDraftHandlers } from './handlers/RunDraftHandlers.js';
import type { RelatedRecordsHandlers } from './handlers/RelatedRecordsHandlers.js';
import type { AiRecordDraftHandlers } from './handlers/AiRecordDraftHandlers.js';
import type { ReadinessHandlers } from './handlers/ReadinessHandlers.js';
import type { ProcurementHandlers } from './handlers/ProcurementHandlers.js';
import type { PromptTemplateHandlers } from './handlers/PromptTemplateHandlers.js';
import type { OntologyTermHandlers } from './handlers/OntologyTermHandlers.js';
import type { VerbActionMapHandlers } from './handlers/VerbActionMapHandlers.js';
import type { FoundryJobHandlers } from './handlers/FoundryJobHandlers.js';
import type { ProtocolIdeHandlers } from './handlers/ProtocolIdeHandlers.js';
import type { ProtocolIntakeHandlers } from './handlers/ProtocolIntakeHandlers.js';
import type { PlannedRunHandlers } from './handlers/PlannedRunHandlers.js';
import type { AiThreadHandlers } from './handlers/AiThreadHandlers.js';
import type { PendingIntentHandlers } from './handlers/PendingIntentHandlers.js';
import type { JsonLdSearchHandlers } from './handlers/JsonLdSearchHandlers.js';
import type { GraphSearchHandlers } from './handlers/GraphSearchHandlers.js';
import type { WorkspaceHandlers } from './handlers/WorkspaceHandlers.js';
import type { ArtifactBlobHandlers } from './handlers/ArtifactBlobHandlers.js';
import type { VendorPdfBlobHandlers } from './handlers/VendorPdfBlobHandlers.js';
import { registryDefinition } from '../registry/labwareTemplates.js';
import { searchLabwareDefinitions } from './labwareDefinitionSearch.js';
import type { RecordStore } from '../store/types.js';
import type { PredicatesHandlers } from './handlers/PredicatesHandlers.js';
import type { ProtocolPromotionHandlers } from './handlers/ProtocolPromotionHandlers.js';
import type { CorpusHandlers } from './handlers/CorpusHandlers.js';
import type { createGcPreviewHandlers } from './handlers/GcPreviewHandlers.js';
import type { StorageHandlers } from './handlers/StorageHandlers.js';
import type { AnalysisHandlers } from './handlers/AnalysisHandlers.js';
import type { HealthResponse } from './types.js';
import { fileURLToPath } from 'node:url';
import { AGENT_ALLOWED_TOOLS } from '../ai/index.js';
import { loadCapabilityCatalogueDir } from '../compiler/journey/capabilityCatalogue.js';
import { getCompoundClassRegistry } from '../registry/CompoundClassRegistry.js';
import { compileJourneyStructure } from '../compiler/journey/journeyCompiler.js';
import { compileJourneyEnvelope, type ResolvedInputVersion } from '../compiler/journey/journeyEnvelope.js';
import { guardJourneyDispatch, loadPolicySetsDir, refuseUnavailableCapability, RULE_DISPATCH_POLICY_UNAVAILABLE } from '../compiler/journey/journeyDispatch.js';
import { JourneyEvidenceStore, JourneyEvidenceStoreError } from '../compiler/journey/journeyEvidenceStore.js';

/**
 * L2-JOURNEY-CAPABILITY-CATALOGUE-1: the shipped catalogue directory, resolved
 * repo-relative exactly like forcedToolCompliance.ts:20 — never from cwd.
 */
const DEFAULT_JOURNEY_CATALOGUE_DIR = fileURLToPath(
  new URL('../../../config/journey/capabilities', import.meta.url),
);

// L2-JOURNEY-EVIDENCE-1 (unit evroute): the notice is product copy required by the item
// text — a bundle is retained evidence, not by itself a compliance claim.
const JOURNEY_EVIDENCE_NOTICE = 'A journey evidence bundle is retained evidence, not by itself a compliance claim: it certifies nothing; it only makes the request, the decisions, the approvals and the effects recoverable for an auditor.';
const RULE_EVIDENCE_REQUEST_INVALID = 'journey_evidence_request_invalid';
const RULE_EVIDENCE_NOT_FOUND = 'journey_evidence_not_found';
const RULE_EVIDENCE_ROOT_UNAVAILABLE = 'journey_evidence_root_unavailable';

/**
 * Options for registering routes.
 */
export interface RouteOptions {
  recordHandlers: RecordHandlers;
  /** Record store for definition-union search (labware-definition records). */
  recordStore?: RecordStore;
  recordSearchHandlers?: RecordSearchHandlers;
  relatedRecordsHandlers?: RelatedRecordsHandlers;
  schemaHandlers: SchemaHandlers;
  validationHandlers: ValidationHandlers;
  uiHandlers?: UIHandlers;
  gitHandlers?: GitHandlers;
  treeHandlers?: TreeHandlers;
  libraryHandlers?: LibraryHandlers;
  ontologyHandlers?: OntologyHandlers;
  resolveHandlers?: ResolveHandlers;
  vocabHandlers?: VocabHandlers;
  aiHandlers?: AIHandlers;
  eventEditorFixHandlers?: EventEditorFixHandlers;
  configHandlers?: ConfigHandlers;
  chatHandlers?: ChatHandlers;
  identityHandlers?: IdentityHandlers;
  authHandlers?: AuthHandlers;
  labSyncHandlers?: import('./handlers/LabSyncHandlers.js').LabSyncHandlers;
  metaHandlers?: MetaHandlers;
  protocolHandlers?: ProtocolHandlers;
  protocolIdeHandlers?: ProtocolIdeHandlers;
  protocolIntakeHandlers?: ProtocolIntakeHandlers;
  plannedRunHandlers?: PlannedRunHandlers;
  componentHandlers?: ComponentHandlers;
  executionHandlers?: ExecutionHandlers;
  measurementHandlers?: MeasurementHandlers;
  biosourceHandlers?: BiosourceHandlers;
  knowledgeAIHandlers?: KnowledgeAIHandlers;
  tagHandlers?: TagHandlers;
  materialPrepHandlers?: MaterialPrepHandlers;
  materialLifecycleHandlers?: MaterialLifecycleHandlers;
  materialProfileHandlers?: MaterialProfileHandlers;
  inventoryShelfHandlers?: InventoryShelfHandlers;
  equipmentHandlers?: EquipmentHandlers;
  vendorExaHandlers?: VendorExaHandlers;
  extractProtocolHandlers?: ExtractProtocolHandlers;
  protocolBuilderHandlers?: ProtocolBuilderHandlers;
  protocolPromotionHandlers?: ProtocolPromotionHandlers;
  corpusHandlers?: CorpusHandlers;
  storageHandlers?: StorageHandlers;
  gcPreviewHandlers?: ReturnType<typeof createGcPreviewHandlers>;
  analysisHandlers?: AnalysisHandlers;
  checkinHandlers?: CheckinHandlers;
  platformHandlers?: PlatformHandlers;
  labSettingsHandlers?: LabSettingsHandlers;
  ownershipPolicyHandlers?: OwnershipPolicyHandlers;
  /** QMS8-A: read-only GET /settings/permissions aggregate. */
  permissionsHandlers?: PermissionsHandlers;
  /** Workspace-context Access panel: narrow self-only target-scoped capability read. */
  workspaceContextAccessHandlers?: import('./handlers/WorkspaceContextAccessHandlers.js').WorkspaceContextAccessHandlers;
  lifecycleHandlers?: LifecycleHandlers;
  signatureHandlers?: SignatureHandlers;
  vendorSearchHandlers?: VendorSearchHandlers;
  vendorDocumentHandlers?: VendorDocumentHandlers;
  chemistryHandlers?: ChemistryHandlers;
  ingestionHandlers?: IngestionHandlers;
  ingestionAIHandlers?: IngestionAIHandlers;
  aiIngestionHandlers?: AiIngestionHandlers;
  humanStepsHandlers?: HumanStepsHandlers;
  extractHandlers?: ExtractHandlers;
  materialAIHandlers?: MaterialAIHandlers;
  semanticsHandlers?: SemanticsHandlers;
  runWorkspaceHandlers?: RunWorkspaceHandlers;
  runSheetHandlers?: RunSheetHandlers;
  runDraftHandlers?: RunDraftHandlers;
  aiRecordDraftHandlers?: AiRecordDraftHandlers;
  readinessHandlers?: ReadinessHandlers;
  procurementHandlers?: ProcurementHandlers;
  promptTemplateHandlers?: PromptTemplateHandlers;
  ontologyTermHandlers?: OntologyTermHandlers;
  verbActionMapHandlers?: VerbActionMapHandlers;
  foundryJobHandlers?: FoundryJobHandlers;
  aiThreadHandlers?: AiThreadHandlers;
  /** L2-JOURNEY-CHECKPOINT-1: the pending-intent checkpoint routes under the same /ai/threads family. */
  pendingIntentHandlers?: PendingIntentHandlers;
  jsonLdSearchHandlers?: JsonLdSearchHandlers;
  graphSearchHandlers?: GraphSearchHandlers;
  workspaceHandlers?: WorkspaceHandlers;
  artifactBlobHandlers?: ArtifactBlobHandlers;
  vendorPdfBlobHandlers?: VendorPdfBlobHandlers;
  predicatesHandlers?: PredicatesHandlers;
  specSheetHandlers?: SpecSheetHandlers;
  schemaCount: () => number;
  ruleCount: () => number;
  /**
   * Reload the declarative schema surface in place (schemas + lint + UI specs) without a restart.
   * Set by server.ts from the live registry/validator/lint/ui instances. Absent => the route
   * answers 501 rather than pretending to have reloaded.
   */
  reloadSurface?: () => Promise<import('../config/reloadSchemaSurface.js').ReloadResult>;
  uiSpecCount?: () => number;
  aiInfo?: { available: boolean; inferenceUrl: string; model: string; provider?: string; error?: string };
  getAiInfo?: () => { available: boolean; inferenceUrl: string; model: string; provider?: string; error?: string } | undefined;
  /**
   * L2-JOURNEY-CAPABILITY-CATALOGUE-1: directory of capability descriptor YAML.
   * Absent => the shipped repo-relative config/journey/capabilities. Optional so
   * every existing registerRoutes caller is untouched.
   */
  journeyCatalogueDir?: string;
  /**
   * L2-JOURNEY-POLICY-1: directory of declared policy-set YAML, re-read per
   * dispatch so an edit is visible without a restart. Absent => dispatch is
   * REFUSED (restrictive default: a missing policy surface is not a permission);
   * an empty directory is likewise a refusal, never a pass.
   */
  journeyPolicySetDir?: string;
  /**
   * L2-JOURNEY-EVIDENCE-1 (unit evroute): root directory of the durable journey
   * evidence store, read PER REQUEST so a bundle written after boot is served
   * without a restart. Absent => GET /journey/evidence REFUSES (restrictive
   * default: the route never guesses a root from cwd).
   */
  journeyEvidenceRootDir?: string;
}

/**
 * Register all API routes on a Fastify instance.
 */
export function registerRoutes(
  fastify: FastifyInstance,
  options: RouteOptions
): void {
  const {
    recordHandlers,
    recordStore,
    schemaHandlers,
    validationHandlers,
    schemaCount,
    ruleCount,
    reloadSurface,
  } = options;
  
  // ============================================================================
  // Health Check
  // ============================================================================
  
  fastify.get('/health', async (): Promise<HealthResponse> => {
    const components: HealthResponse['components'] = {
      schemas: { loaded: schemaCount() },
      lintRules: { loaded: ruleCount() },
    };
    const currentAiInfo = options.getAiInfo?.() ?? options.aiInfo;
    if (currentAiInfo) {
      components!.ai = currentAiInfo;
    }
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      components,
    };
  });

  // ============================================================================
  // Operator: reload the declarative schema surface WITHOUT a restart
  // ============================================================================
  // Brad 2026-11-12: `tsx --watch` reloads TypeScript but NOT YAML, so every schema/UI/lint
  // change forced a full backend restart and serialised the lane behind it. This route reloads
  // schemas + lint specs + UI specs in place over the LIVE instances (no handler re-wiring), and
  // reports any boot-only surface (lifecycles, policy bundles, registry) that still needs a
  // restart instead of pretending it covered them.
  // Local operator route: it writes no records and changes no policy — it re-reads data files.
  fastify.post('/admin/reload', async (_req, reply) => {
    if (!reloadSurface) {
      reply.status(501);
      return { error: 'NOT_WIRED', message: 'Schema reload is not wired on this build.' };
    }
    try {
      const result = await reloadSurface();
      reply.status(result.ok ? 200 : 500);
      return result;
    } catch (err) {
      reply.status(500);
      return {
        ok: false,
        error: 'RELOAD_FAILED',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  });
  
  // ============================================================================
  // Meta Routes (optional - requires metaHandlers)
  // ============================================================================

  const { metaHandlers } = options;

  if (metaHandlers) {
    fastify.get('/meta', metaHandlers.getMeta);
    fastify.post('/sync', metaHandlers.postSync);
  }

  // ============================================================================
  // Record Routes
  // ============================================================================
  
  // List records
  fastify.post('/workspace/validate-moves', recordHandlers.previewMoves.bind(recordHandlers));
  fastify.get('/records', recordHandlers.listRecords.bind(recordHandlers));
  
  // Get single record
  // L2-RECORD-DELETE-DEPENDENTS-1 criterion (d): static path must be registered before :id param
  fastify.get('/records/dangling-references', recordHandlers.listDanglingReferences.bind(recordHandlers));
  fastify.post('/records/:id/inquiry', recordHandlers.readInquiry.bind(recordHandlers));
  fastify.get('/records/:id/revisions', recordHandlers.listRevisions.bind(recordHandlers));
  fastify.post('/records/:id/draft-copy', recordHandlers.draftCopy.bind(recordHandlers));
  fastify.post('/records/:id/accept-graph', recordHandlers.acceptGraph.bind(recordHandlers));
  fastify.get('/records/:id', recordHandlers.getRecord.bind(recordHandlers));
  
  // Create record
  fastify.post('/records', recordHandlers.createRecord.bind(recordHandlers));
  
  // Update record
  fastify.put('/records/:id', recordHandlers.updateRecord.bind(recordHandlers));
  
  // Delete record
  fastify.delete('/records/:id', recordHandlers.deleteRecord.bind(recordHandlers));

  // List claims
  fastify.get('/claims', recordHandlers.listClaims.bind(recordHandlers));

  // Check claim duplicates
  fastify.post('/claims/check-duplicates', recordHandlers.checkClaimDuplicates.bind(recordHandlers));

  // Related records (reverse-reference query)
  const { relatedRecordsHandlers } = options;
  if (relatedRecordsHandlers) {
    fastify.get('/records/:id/related', relatedRecordsHandlers.getRelatedRecords.bind(relatedRecordsHandlers));
  }

  // ============================================================================
  // Journey Capability Catalogue (L2-JOURNEY-CAPABILITY-CATALOGUE-1)
  // ============================================================================
  // Read-only served surface for the admitted capability catalogue. The directory
  // is re-read PER REQUEST (no module cache), so a YAML-only capability needs no
  // TypeScript change. Admission — Ajv shape plus handler_ref membership — is
  // unit 2's loadCapabilityCatalogueDir/admitCapabilityCatalogue; the known set is
  // the shipped AGENT_ALLOWED_TOOLS, never a literal list here. A rejection is a
  // 200 carrying diagnostics, never a 500 and never a silently empty list.
  fastify.get('/journey/capabilities', async () => {
    const dir = options.journeyCatalogueDir ?? DEFAULT_JOURNEY_CATALOGUE_DIR;
    try {
      const admitted = await loadCapabilityCatalogueDir(dir, new Set(AGENT_ALLOWED_TOOLS));
      return {
        capabilities: admitted.capabilities,
        diagnostics: admitted.ok ? [] : admitted.diagnostics,
      };
    } catch (error) {
      // Absent/unreadable directory: an empty catalogue WITH a named diagnostic.
      return {
        capabilities: [],
        diagnostics: [
          `${dir}: could not read capability catalogue directory: ${error instanceof Error ? error.message : String(error)}`,
        ],
      };
    }
  });

  // L2-JOURNEY-COMPILER-1 (unit croute): THIN compile route. One call to the shipped
  // compileJourneyStructure, relayed verbatim — manifest or lint diagnostics; never a second
  // validation authority, never a 500 for a bad document; only a malformed request ENVELOPE is a
  // 400, and even it carries { ok, diagnostics }. Catalogue re-read PER REQUEST, as above.
  fastify.post('/journey/compile', async (request, reply) => {
    const body = request.body as { document?: unknown } | null | undefined;
    const document = body === null || body === undefined ? undefined : body.document;
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      return reply.code(400).send({ ok: false, diagnostics: [{
        rule: 'journey_compile_request_invalid',
        message: `document must be a non-null object; received ${document === null ? 'null' : Array.isArray(document) ? 'array' : typeof document}`,
      }] });
    }
    const dir = options.journeyCatalogueDir ?? DEFAULT_JOURNEY_CATALOGUE_DIR;
    try {
      const admitted = await loadCapabilityCatalogueDir(dir, new Set(AGENT_ALLOWED_TOOLS));
      const result = compileJourneyStructure(document, admitted.capabilities);
      const catalogue_diagnostics = admitted.ok ? [] : admitted.diagnostics;
      return result.ok
        ? { ok: true, manifest: result.manifest, catalogue_diagnostics }
        : { ok: false, diagnostics: result.diagnostics, catalogue_diagnostics };
    } catch (error) {
      return { ok: false, catalogue_diagnostics: [], diagnostics: [{
        rule: 'journey_catalogue_unavailable',
        message: `${dir}: could not read capability catalogue directory: ${error instanceof Error ? error.message : String(error)}`,
      }] };
    }
  });

  // L2-JOURNEY-POLICY-1 (unit psdispatch3): the ONE place a compiled envelope is
  // handed on. The envelope is built here from the document + the admitted
  // catalogue, policy sets are re-read PER REQUEST, and only guardJourneyDispatch
  // decides — this adapter derives no attribute and reads none from the body.
  fastify.post('/journey/dispatch', async (request, reply) => {
    const body = request.body as { document?: unknown; step_id?: unknown; current_inputs?: unknown } | null | undefined;
    const document = body === null || body === undefined ? undefined : body.document;
    const stepId = body === null || body === undefined ? undefined : body.step_id;
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      return reply.code(400).send({ ok: false, diagnostics: [{ rule: 'journey_dispatch_request_invalid', message: 'document must be a non-null object' }] });
    }
    if (typeof stepId !== 'string' || stepId.length === 0) {
      return reply.code(400).send({ ok: false, diagnostics: [{ rule: 'journey_dispatch_request_invalid', message: 'step_id must be a non-empty string' }] });
    }
    const policyDir = options.journeyPolicySetDir;
    if (policyDir === undefined) {
      return reply.code(403).send({ ok: false, diagnostics: [{ rule: RULE_DISPATCH_POLICY_UNAVAILABLE, message: 'no journey policy-set directory is configured; dispatch is refused by the restrictive default', step_id: stepId }] });
    }
    const current: ResolvedInputVersion[] = body !== null && body !== undefined && Array.isArray(body.current_inputs)
      ? body.current_inputs as ResolvedInputVersion[]
      : [];
    try {
      const admitted = await loadCapabilityCatalogueDir(options.journeyCatalogueDir ?? DEFAULT_JOURNEY_CATALOGUE_DIR, new Set(AGENT_ALLOWED_TOOLS));
      const compiled = compileJourneyStructure(document, admitted.capabilities);
      if (!compiled.ok) return reply.code(400).send({ ok: false, diagnostics: compiled.diagnostics });
      const built = compileJourneyEnvelope(compiled.manifest, document, stepId, current);
      if (!built.ok) return reply.code(400).send({ ok: false, diagnostics: built.diagnostics });
      const capability = admitted.capabilities.find((d) => d.capability_id === built.envelope.capability_ref);
      if (capability === undefined) {
        return reply.code(403).send({ ok: false, diagnostics: [{ rule: RULE_DISPATCH_POLICY_UNAVAILABLE, message: `${built.envelope.capability_ref}: capability descriptor is not admitted; dispatch is refused`, step_id: stepId }] });
      }
      // L2-JOURNEY-NOUN-CREATE-1 (unit capguard): declared is not enabled.
      // An execution precondition, consulted AHEAD of policy: a descriptor
      // that exists in the catalogue but declares status.available_now: false
      // may never be handed on, and the refusal is a diagnostic — no policy
      // set is evaluated here, and none is fabricated to carry the refusal.
      const refusal = refuseUnavailableCapability(capability, stepId);
      if (refusal !== undefined) {
        return reply.code(403).send({ ok: false, diagnostics: [refusal] });
      }
      const sets = await loadPolicySetsDir(policyDir);
      if (sets.length === 0) {
        return reply.code(403).send({ ok: false, diagnostics: [{ rule: RULE_DISPATCH_POLICY_UNAVAILABLE, message: `${policyDir}: no policy set declared; dispatch is refused`, step_id: stepId }] });
      }
      const result = guardJourneyDispatch({ envelope: built.envelope, capability, sets, now: new Date().toISOString() });
      return reply.code(result.allowed ? 200 : 403).send({ ok: result.allowed, record: result.record, diagnostics: result.diagnostics });
    } catch (error) {
      return reply.code(403).send({ ok: false, diagnostics: [{ rule: RULE_DISPATCH_POLICY_UNAVAILABLE, message: `dispatch refused: policy evaluation from ${policyDir} failed: ${error instanceof Error ? error.message : String(error)}`, step_id: stepId }] });
    }
  });

  // L2-JOURNEY-EVIDENCE-1 (unit evroute): READ-ONLY surface for one retained bundle.
  // journey_id/revision are QUERYSTRING params because a schema-legal id may contain
  // '/' and '@' (a path segment would split it into a different id than the citation
  // names). The store is PER REQUEST and only its OWN load/verify are called: this
  // route re-hashes, repairs and validates nothing; a tampered document is served as
  // verify.ok:false with the bundle refused (null), never silently re-hashed to "valid".
  fastify.get('/journey/evidence', async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const journeyId = query['journey_id'];
    const rawRevision = query['revision'];
    if (typeof journeyId !== 'string' || journeyId.length === 0) {
      return reply.code(400).send({ ok: false, diagnostics: [{ rule: RULE_EVIDENCE_REQUEST_INVALID, message: 'journey_id must be a non-empty string in the querystring' }] });
    }
    const revision = typeof rawRevision === 'string' && /^[1-9][0-9]*$/u.test(rawRevision) ? Number(rawRevision) : Number.NaN;
    if (!Number.isSafeInteger(revision)) {
      return reply.code(400).send({ ok: false, diagnostics: [{ rule: RULE_EVIDENCE_REQUEST_INVALID, message: `revision must be a positive integer in the querystring; received ${typeof rawRevision === 'string' ? `'${rawRevision}'` : 'nothing'}` }] });
    }
    const rootDir = options.journeyEvidenceRootDir;
    if (rootDir === undefined) {
      return reply.code(403).send({ ok: false, diagnostics: [{ rule: RULE_EVIDENCE_ROOT_UNAVAILABLE, message: 'no journey evidence root directory is configured; the evidence surface is refused by the restrictive default' }] });
    }
    const store = new JourneyEvidenceStore({ rootDir });
    try {
      const verify = await store.verify(journeyId, revision);
      const bundle = await store.load(journeyId, revision);
      if (bundle === null && verify.mismatches.length === 0) {
        return reply.code(404).send({ ok: false, diagnostics: [{ rule: RULE_EVIDENCE_NOT_FOUND, message: `journey '${journeyId}' revision ${revision}: no schema-valid bundle is stored under ${rootDir} — a failed read is reported, never a defaulted bundle` }] });
      }
      return { ok: true, bundle, verify, notice: JOURNEY_EVIDENCE_NOTICE };
    } catch (error) {
      if (error instanceof JourneyEvidenceStoreError) {
        return reply.code(400).send({ ok: false, diagnostics: [{ rule: error.rule, message: error.message }] });
      }
      throw error;
    }
  });

  // Identity / groups / sharing (optional - requires identityHandlers)
  const { identityHandlers, authHandlers } = options;

  // Lab-sync (test-your-food.com event sync) admin surface. Mounted whenever
  // the app is built (handlers always exist); routes report LAB_SYNC_DISABLED
  // when no worker was configured. Status is safe read-only.
  const { labSyncHandlers } = options;
  if (labSyncHandlers) {
    fastify.get('/lab-sync/status', labSyncHandlers.status.bind(labSyncHandlers));
    fastify.post('/lab-sync/poll-once', labSyncHandlers.pollOnce.bind(labSyncHandlers));
    fastify.post('/lab-sync/push-once', labSyncHandlers.pushOnce.bind(labSyncHandlers));
    fastify.post('/lab-sync/start', labSyncHandlers.start.bind(labSyncHandlers));
    fastify.post('/lab-sync/stop', labSyncHandlers.stop.bind(labSyncHandlers));
  }
  if (authHandlers) {
    fastify.get('/auth/lab-setup', authHandlers.labSetup);
    fastify.post<{ Body: { userId: string } }>('/auth/lab-setup', (request, reply) =>
      authHandlers.assignInitialAdmin(request, reply, recordHandlers));
    fastify.post('/auth/login', authHandlers.login.bind(authHandlers));
    fastify.post('/auth/logout', authHandlers.logout.bind(authHandlers));
    fastify.post('/auth/set-password', authHandlers.setPassword.bind(authHandlers));
  }
  if (identityHandlers) {
    fastify.get('/me', identityHandlers.getMe.bind(identityHandlers));
    fastify.patch('/me', identityHandlers.updateMe.bind(identityHandlers));
    fastify.get('/users', identityHandlers.listUsers.bind(identityHandlers));
    fastify.post('/users', identityHandlers.createUser.bind(identityHandlers));
    fastify.get('/records/:id/access-policy', identityHandlers.getAccessPolicy.bind(identityHandlers));
    fastify.put('/records/:id/access-policy', identityHandlers.putAccessPolicy.bind(identityHandlers));
    fastify.get('/groups', identityHandlers.listGroups.bind(identityHandlers));
    fastify.post('/groups', identityHandlers.createGroup.bind(identityHandlers));
    fastify.post('/groups/:id/members', identityHandlers.addGroupMember.bind(identityHandlers));
    fastify.delete('/groups/:id/members/:principalId', identityHandlers.removeGroupMember.bind(identityHandlers));
  }

  // ============================================================================
  // Record Search Route
  // ============================================================================

  const { recordSearchHandlers } = options;
  if (recordSearchHandlers) {
    fastify.post('/ai/search-records', recordSearchHandlers.searchRecords.bind(recordSearchHandlers));
    fastify.post('/ai/precompile-record', recordSearchHandlers.precompileRecord.bind(recordSearchHandlers));
  }

  // ============================================================================
  // Schema Routes
  // ============================================================================
  
  // List schemas
  fastify.get('/schemas', schemaHandlers.listSchemas.bind(schemaHandlers));
  
  // Get schema by $id (URL-encoded)
  fastify.get('/schemas/:id', schemaHandlers.getSchema.bind(schemaHandlers));
  
  // Get schema by file path (URL-encoded)
  fastify.get('/schemas/by-path/:path', schemaHandlers.getSchemaByPath.bind(schemaHandlers));
  
  // ============================================================================
  // Validation Routes
  // ============================================================================
  
  // Validate payload against schema
  fastify.post('/validate', validationHandlers.validate.bind(validationHandlers));
  
  // Lint payload
  fastify.post('/lint', validationHandlers.lint.bind(validationHandlers));
  
  // Full validation (validate + lint)
  fastify.post('/validate-full', validationHandlers.validateFull.bind(validationHandlers));
  
  // ============================================================================
  // UI Routes (optional - requires uiHandlers)
  // ============================================================================
  
  const { uiHandlers } = options;
  
  if (uiHandlers) {
    // List UI specs
    fastify.get('/ui/specs', uiHandlers.listUISpecs.bind(uiHandlers));
    
    // Get UI spec for a schema
    fastify.get('/ui/schema/:schemaId', uiHandlers.getUISpecForSchema.bind(uiHandlers));
    
    // Get record with UI spec (for rendering)
    fastify.get('/ui/record/:recordId', uiHandlers.getRecordWithUI.bind(uiHandlers));
    
    // Get editor projection for a record
    fastify.get('/ui/record/:recordId/editor', uiHandlers.getRecordEditorProjection.bind(uiHandlers));

    // Get a draft editor projection for create mode (POST /ui/schema/:schemaId/editor-draft)
    fastify.post('/ui/schema/:schemaId/editor-draft', uiHandlers.getEditorDraftProjection.bind(uiHandlers));

    // Get editor slot suggestions for a record
    fastify.post('/ui/record/:recordId/editor/suggestions', uiHandlers.getRecordEditorSlotSuggestions.bind(uiHandlers));
  }
  
  // ============================================================================
  // Git Routes (optional - requires gitHandlers)
  // ============================================================================
  
  const { gitHandlers } = options;
  
  if (gitHandlers) {
    // Get git status (branch, modified files, etc.)
    fastify.get('/git/status', gitHandlers.getStatus.bind(gitHandlers));
    
    // Commit and push changes
    fastify.post('/git/commit-push', gitHandlers.commitAndPush.bind(gitHandlers));
    
    // Pull latest changes from remote
    fastify.post('/git/sync', gitHandlers.sync.bind(gitHandlers));
    
    // Push committed changes
    fastify.post('/git/push', gitHandlers.push.bind(gitHandlers));
  }
  
  // ============================================================================
  // Tree Routes (optional - requires treeHandlers)
  // ============================================================================
  
  const { treeHandlers } = options;
  
  if (treeHandlers) {
    fastify.get('/templates/search', treeHandlers.searchTemplates.bind(treeHandlers));
    fastify.post('/templates/:id/materialize', treeHandlers.materializeTemplate.bind(treeHandlers));

    // Run method attachment + summary
    fastify.get('/runs/:id/method', treeHandlers.getRunMethod.bind(treeHandlers));
    fastify.post('/runs/create-from-template', treeHandlers.createRunFromTemplate.bind(treeHandlers));
    fastify.post('/runs/:id/method/attach-template', treeHandlers.attachTemplateToRunMethod.bind(treeHandlers));
    fastify.post('/runs/:id/inputs/:templateLabwareId/create-upstream-run', treeHandlers.createUpstreamRunForInput.bind(treeHandlers));
    fastify.post('/runs/:id/inputs/:templateLabwareId/use-existing-plate', treeHandlers.useExistingPlateForInput.bind(treeHandlers));
    fastify.post('/runs/:id/outputs/:outputId/promote', treeHandlers.promoteRunOutput.bind(treeHandlers));

    // Get study hierarchy tree
    fastify.get('/tree/studies', treeHandlers.getStudies.bind(treeHandlers));

    // Materials + labware used across a project's runs, anchored to experiment/run
    fastify.get('/studies/:studyId/inventory-usage', treeHandlers.getStudyInventoryUsage.bind(treeHandlers));

    // Get records for a run
    fastify.get('/tree/records', treeHandlers.getRecordsForRun.bind(treeHandlers));

    // Get inbox records
    fastify.get('/tree/inbox', treeHandlers.getInbox.bind(treeHandlers));

    // Search records by title
    fastify.get('/tree/search', treeHandlers.searchRecords.bind(treeHandlers));

    // List all runs across studies (flat, non-hierarchical)
    fastify.get('/runs', treeHandlers.listRuns.bind(treeHandlers));

    // Relationships — query typed edges between first-class objects
    fastify.get('/relationships', treeHandlers.listRelationships.bind(treeHandlers));

    // File a record from inbox into a run
    fastify.post('/records/:id/file', treeHandlers.fileRecord.bind(treeHandlers));

    // Rebuild the index
    fastify.post('/index/rebuild', treeHandlers.rebuildIndex.bind(treeHandlers));
  }

  const { runWorkspaceHandlers } = options;

  if (runWorkspaceHandlers) {
    fastify.get('/runs/:id/workspace', runWorkspaceHandlers.getRunWorkspace.bind(runWorkspaceHandlers));
    fastify.get('/runs/:id/analysis-bundle', runWorkspaceHandlers.getRunAnalysisBundle.bind(runWorkspaceHandlers));
    fastify.get('/runs/:id/ai-context', runWorkspaceHandlers.getRunAiContext.bind(runWorkspaceHandlers));
    // Controls & QMS Plan 5 (M2): read-only auditor packet export
    // (?format=yaml|markdown). Strictly a read path — no write surface.
    fastify.get('/runs/:id/auditor-packet', runWorkspaceHandlers.getAuditorPacket.bind(runWorkspaceHandlers));
  }

  // GC-12 (deliverable D): the GC run-sheet attach + Analyze routes. Thin glue
  // over the GC-4 shipped registration service (CALL IT, don't edit it). The
  // conditional pattern mirrors runWorkspaceHandlers above — absent handler
  // (e.g. a server built without the run-sheet leg) registers nothing.
  const { runSheetHandlers } = options;

  if (runSheetHandlers) {
    fastify.post('/acquisition-packages/register', runSheetHandlers.register.bind(runSheetHandlers));
    fastify.post('/acquisition-packages/:id/analysis-inputs', runSheetHandlers.analysisInputs.bind(runSheetHandlers));
  }

  // ============================================================================
  // Run-Centered Workflow Routes (optional - requires runDraftHandlers)
  // ============================================================================

  const { runDraftHandlers } = options;

  if (runDraftHandlers) {
    // Event Graph Draft/Accept
    fastify.post('/runs/:id/event-graph/draft', runDraftHandlers.draftEventGraph.bind(runDraftHandlers));
    fastify.post('/runs/:id/event-graph/accept', runDraftHandlers.acceptEventGraph.bind(runDraftHandlers));

    // Meaning (Biological Context) Draft/Accept
    fastify.get('/runs/:id/meaning', runDraftHandlers.getMeaning.bind(runDraftHandlers));
    fastify.post('/runs/:id/meaning/draft', runDraftHandlers.draftMeaning.bind(runDraftHandlers));
    fastify.post('/runs/:id/meaning/accept', runDraftHandlers.acceptMeaning.bind(runDraftHandlers));

    // Readouts
    fastify.get('/runs/:id/readouts', runDraftHandlers.getReadouts.bind(runDraftHandlers));

    // Results
    fastify.post('/runs/:id/results', runDraftHandlers.createResults.bind(runDraftHandlers));
    fastify.get('/runs/:id/results', runDraftHandlers.getResults.bind(runDraftHandlers));
    fastify.post('/runs/:id/results/:jobId/approve', runDraftHandlers.approveResults.bind(runDraftHandlers));

    // Evidence Draft/Accept
    fastify.post('/runs/:id/evidence/draft', runDraftHandlers.draftEvidence.bind(runDraftHandlers));
    fastify.post('/runs/:id/evidence/accept', runDraftHandlers.acceptEvidence.bind(runDraftHandlers));

    // Result-to-Evidence Pipeline
    fastify.post('/runs/:id/results/interpret', runDraftHandlers.interpretResults.bind(runDraftHandlers));
    fastify.post('/runs/:id/evidence/assemble', runDraftHandlers.assembleEvidence.bind(runDraftHandlers));
    fastify.post('/runs/:id/assertions/draft', runDraftHandlers.draftAssertions.bind(runDraftHandlers));
    fastify.post('/runs/:id/assertions/check-contradictions', runDraftHandlers.checkContradictions.bind(runDraftHandlers));
  }

  // ============================================================================
  // Library Routes (optional - requires libraryHandlers)
  // ============================================================================

  const { libraryHandlers } = options;

  if (libraryHandlers) {
    // Static paths before parameterized
    fastify.get('/library/search', libraryHandlers.searchLibrary.bind(libraryHandlers));
    fastify.get('/library/stats', libraryHandlers.getLibraryStats.bind(libraryHandlers));
    fastify.get('/library/:type', libraryHandlers.listLibraryType.bind(libraryHandlers));
    fastify.post('/library/promote', libraryHandlers.promoteOntologyTerm.bind(libraryHandlers));
    fastify.post('/library/promote-context', libraryHandlers.promoteContext.bind(libraryHandlers));
    fastify.post('/library/reindex', libraryHandlers.reindexLibrary.bind(libraryHandlers));
  }

  // ============================================================================
  // Ontology Routes (optional - requires ontologyHandlers)
  // ============================================================================

  const { ontologyHandlers } = options;

  if (ontologyHandlers) {
    fastify.get('/ontology/search', ontologyHandlers.searchOntology.bind(ontologyHandlers));
  }

  // ============================================================================
  // Resolve spine (optional - requires resolveHandlers)
  // ============================================================================

  const { resolveHandlers } = options;

  if (resolveHandlers) {
    fastify.post('/resolve', resolveHandlers.resolveTerm.bind(resolveHandlers));
  }

  // Local-namespace term minting — the ontology funnel's floor
  // (creation-entry-points spec §6). Optional like the resolve spine
  // it complements.
  const { vocabHandlers } = options;

  if (vocabHandlers) {
    fastify.post('/vocab/mint', vocabHandlers.mintTerm.bind(vocabHandlers));
  }

  const { vendorSearchHandlers } = options;

  if (vendorSearchHandlers) {
    fastify.get('/vendors/search', vendorSearchHandlers.searchVendors.bind(vendorSearchHandlers));
    fastify.get('/vendors/protocol-ide/documents', vendorSearchHandlers.searchProtocolIdeDocuments.bind(vendorSearchHandlers));
    fastify.post('/vendors/graph-lemur/pdfs/plan', {bodyLimit: 96 * 1024}, vendorSearchHandlers.planDocumentSearch.bind(vendorSearchHandlers));
    fastify.get('/vendors/graph-lemur/pdfs', vendorSearchHandlers.searchGraphLemurPdfs.bind(vendorSearchHandlers));
    fastify.post('/vendors/graph-lemur/pdfs/ingest', vendorSearchHandlers.ingestGraphLemurPdf.bind(vendorSearchHandlers));
    // Allow a 25 MiB document plus base64 expansion and JSON metadata.
    fastify.post('/vendors/graph-lemur/pdfs/upload', { bodyLimit: 34 * 1024 * 1024 }, vendorSearchHandlers.ingestGraphLemurPdfUpload.bind(vendorSearchHandlers));
  }

  const { equipmentHandlers } = options;
  if (equipmentHandlers) {
    fastify.get('/equipment/exa-search', equipmentHandlers.searchExa.bind(equipmentHandlers));
    fastify.post('/equipment/from-exa', equipmentHandlers.createFromExa.bind(equipmentHandlers));
  }

  // Exa-backed vendor product search + creation across materials/labware/equipment.
  // Mirrors the equipment pair but is category-generic; used by the event-editor
  // Add-material / Add-labware flows and the AI chat slash resolvers.
  const { vendorExaHandlers } = options;
  if (vendorExaHandlers) {
    fastify.post('/vendor/exa/search', vendorExaHandlers.searchExa.bind(vendorExaHandlers));
    fastify.post('/vendor/exa/from', vendorExaHandlers.createFromExa.bind(vendorExaHandlers));
  }

  const { vendorDocumentHandlers } = options;

  if (vendorDocumentHandlers) {
    fastify.post('/vendors/:id/documents/extract', vendorDocumentHandlers.extractVendorDocument.bind(vendorDocumentHandlers));
  }

  // Spec-sheet extraction engine: url + recordKind -> proposals (no store writes)
  const { specSheetHandlers } = options;
  if (specSheetHandlers) {
    fastify.post('/ingestion/spec-sheet/extract', specSheetHandlers.extractSpecSheet.bind(specSheetHandlers));
  }

  const { chemistryHandlers } = options;

  if (chemistryHandlers) {
    fastify.get('/chemistry/molecular-weight', chemistryHandlers.resolveMolecularWeight.bind(chemistryHandlers));
  }

  const { semanticsHandlers } = options;

  if (semanticsHandlers) {
    fastify.get('/semantics/instruments', semanticsHandlers.listInstruments.bind(semanticsHandlers));
    fastify.get('/semantics/readouts', semanticsHandlers.listReadouts.bind(semanticsHandlers));
    fastify.get('/semantics/assays', semanticsHandlers.listAssays.bind(semanticsHandlers));
    fastify.get('/semantics/measurement-contexts', semanticsHandlers.listMeasurementContexts.bind(semanticsHandlers));
    fastify.post('/semantics/measurement-contexts', semanticsHandlers.createMeasurementContext.bind(semanticsHandlers));
    fastify.get('/semantics/well-groups', semanticsHandlers.listWellGroups.bind(semanticsHandlers));
    fastify.post('/semantics/well-groups', semanticsHandlers.createWellGroup.bind(semanticsHandlers));
    fastify.get('/semantics/well-role-assignments', semanticsHandlers.listWellRoleAssignments.bind(semanticsHandlers));
    fastify.get('/semantics/well-context-preview', semanticsHandlers.previewWellContext.bind(semanticsHandlers));
    fastify.get('/semantics/control-patterns', semanticsHandlers.listControlPatterns.bind(semanticsHandlers));
    fastify.post('/semantics/control-translation/propose', semanticsHandlers.proposeControlTranslation.bind(semanticsHandlers));
    fastify.post('/semantics/well-role-assignments', semanticsHandlers.createWellRoleAssignment.bind(semanticsHandlers));
    fastify.post('/semantics/control-evaluation-preview', semanticsHandlers.previewControlEvaluation.bind(semanticsHandlers));
    fastify.post('/semantics/control-evaluation', semanticsHandlers.publishControlEvaluation.bind(semanticsHandlers));
    // Controls & QMS Plan 5 (M1): deviation drafting. Preview is PURE (zero
    // writes); accept is the explicit human decision through the governed
    // store/lifecycle path. Reject intentionally has NO endpoint — it writes
    // nothing, not even an audit row.
    fastify.post('/semantics/deviation-draft-preview', semanticsHandlers.previewDeviationDraft.bind(semanticsHandlers));
    fastify.post('/semantics/deviation-drafts/accept', semanticsHandlers.acceptDeviationDraft.bind(semanticsHandlers));
  }

  // ============================================================================
  // Tag Suggestion Routes (optional - requires tagHandlers)
  // ============================================================================

  const { tagHandlers } = options;

  if (tagHandlers) {
    fastify.get('/tags/suggest', tagHandlers.suggestTags.bind(tagHandlers));
  }

  const { materialPrepHandlers } = options;
  if (materialPrepHandlers) {
    fastify.get('/materials/formulations/summary', materialPrepHandlers.getFormulationsSummary.bind(materialPrepHandlers));
    fastify.get('/materials/inventory', materialPrepHandlers.getInventory.bind(materialPrepHandlers));
    fastify.post('/materials/formulations/copilot/draft-from-text', materialPrepHandlers.draftFormulationFromText.bind(materialPrepHandlers));
    fastify.post('/materials/formulations/copilot/explain', materialPrepHandlers.explainFormulationDraft.bind(materialPrepHandlers));
    fastify.post('/materials/formulations/copilot/suggest-missing', materialPrepHandlers.suggestMissingFormulationFields.bind(materialPrepHandlers));
    fastify.post('/materials/formulations/copilot/flatten', materialPrepHandlers.flattenFormulationComposition.bind(materialPrepHandlers));
    fastify.post('/materials/formulations', materialPrepHandlers.createFormulation.bind(materialPrepHandlers));
    fastify.post('/materials/recipes/:id/execute', materialPrepHandlers.executeRecipe.bind(materialPrepHandlers));
  }

  const { materialProfileHandlers } = options;
  if (materialProfileHandlers) {
    fastify.get('/materials/profiles', materialProfileHandlers.listProfiles.bind(materialProfileHandlers));
    fastify.get('/materials/profiles/:profileId', materialProfileHandlers.getProfile.bind(materialProfileHandlers));
    fastify.post('/materials/ground-ontology', materialProfileHandlers.groundOntology.bind(materialProfileHandlers));
  }

  // MATRES-SHELF: read-only concept-keyed inventory shelf (side lookup).
  const { inventoryShelfHandlers } = options;
  if (inventoryShelfHandlers) {
    fastify.get('/inventory/shelf', inventoryShelfHandlers.getShelf.bind(inventoryShelfHandlers));
  }

  const { materialLifecycleHandlers } = options;
  if (materialLifecycleHandlers) {
    fastify.get('/materials/search', materialLifecycleHandlers.searchMaterials.bind(materialLifecycleHandlers));
    fastify.get('/materials/:id', materialLifecycleHandlers.getMaterial.bind(materialLifecycleHandlers));
    fastify.get('/materials/:id/lineage', materialLifecycleHandlers.getMaterialLineage.bind(materialLifecycleHandlers));
    fastify.post('/materials/:id/status', materialLifecycleHandlers.updateMaterialStatus.bind(materialLifecycleHandlers));
    fastify.post('/materials/instances', materialLifecycleHandlers.createMaterialInstance.bind(materialLifecycleHandlers));
    fastify.post('/materials/instances/:id/split', materialLifecycleHandlers.splitMaterialInstance.bind(materialLifecycleHandlers));
    fastify.post('/materials/derivations', materialLifecycleHandlers.createMaterialDerivation.bind(materialLifecycleHandlers));
    fastify.post('/materials/promote-from-context', materialLifecycleHandlers.promoteMaterialFromContext.bind(materialLifecycleHandlers));
  }

  const { labSettingsHandlers } = options;
  if (labSettingsHandlers) {
    fastify.get('/settings/lab', labSettingsHandlers.getLabSettings.bind(labSettingsHandlers));
    // QMS-8: the write half of the lab-settings contract (Defect L1-A — the
    // route was absent while SettingsPage already called patchLabSettings).
    fastify.patch('/settings/lab', labSettingsHandlers.patchLabSettings.bind(labSettingsHandlers));
  }

  const { ownershipPolicyHandlers } = options;
  if (ownershipPolicyHandlers) {
    fastify.get('/settings/ownership-policy', ownershipPolicyHandlers.getOwnershipPolicy.bind(ownershipPolicyHandlers));
    fastify.put('/settings/ownership-policy', ownershipPolicyHandlers.putOwnershipPolicy.bind(ownershipPolicyHandlers));
  }

  // QMS8-A: the read-only permissions & roles aggregate (Settings section).
  const { permissionsHandlers } = options;
  if (permissionsHandlers) {
    fastify.get('/settings/permissions', permissionsHandlers.getPermissions.bind(permissionsHandlers));
  }

  // Workspace-context Access panel: the narrow self-only, target-scoped
  // capability read (every capability is a real AuthorizationService decision
  // for the resolved viewer — never the org aggregate).
  const { workspaceContextAccessHandlers } = options;
  if (workspaceContextAccessHandlers) {
    fastify.get(
      '/workspace-context/access',
      workspaceContextAccessHandlers.getTargetAccess.bind(workspaceContextAccessHandlers),
    );
    // The workspace strip's parent question: which project owns this target
    // and may the CURRENT viewer see it (authorized/denied/unknown — the
    // denied/unknown paths name nothing).
    fastify.get(
      '/workspace-context/parent',
      workspaceContextAccessHandlers.getParentScope.bind(workspaceContextAccessHandlers),
    );
  }

  const { lifecycleHandlers } = options;
  if (lifecycleHandlers) {
    fastify.get('/lifecycle/:lifecycleId/transitions', lifecycleHandlers.getTransitions.bind(lifecycleHandlers));
  }

  const { signatureHandlers } = options;
  if (signatureHandlers) {
    fastify.post('/signatures', signatureHandlers.mintSignature.bind(signatureHandlers));
  }

  const { platformHandlers } = options;
  if (platformHandlers) {
    fastify.get('/platforms', platformHandlers.listPlatforms.bind(platformHandlers));
    fastify.get('/platforms/:id', platformHandlers.getPlatform.bind(platformHandlers));
  }

  const { ingestionHandlers } = options;
  if (ingestionHandlers) {
    fastify.get('/ingestion/jobs', ingestionHandlers.listJobs.bind(ingestionHandlers));
    fastify.get('/ingestion/jobs/:id', ingestionHandlers.getJob.bind(ingestionHandlers));
    fastify.post('/ingestion/jobs', ingestionHandlers.createJob.bind(ingestionHandlers));
    fastify.post('/ingestion/jobs/:id/artifacts', ingestionHandlers.addArtifact.bind(ingestionHandlers));
    fastify.post('/ingestion/jobs/:id/run', ingestionHandlers.runJob.bind(ingestionHandlers));
    fastify.post('/ingestion/jobs/:id/bundles/:bundleId/approve', ingestionHandlers.approveBundle.bind(ingestionHandlers));
    fastify.post('/ingestion/jobs/:id/bundles/:bundleId/publish', ingestionHandlers.publishBundle.bind(ingestionHandlers));
    fastify.post('/ingestion/jobs/:id/extraction-spec', ingestionHandlers.attachExtractionSpec.bind(ingestionHandlers));
  }

  // ============================================================================
  // Extract Routes (optional - requires extractHandlers)
  // ============================================================================

  const { extractHandlers } = options;
  if (extractHandlers) {
    fastify.post('/extract', extractHandlers.extract.bind(extractHandlers));
    fastify.post('/extract/upload', extractHandlers.upload.bind(extractHandlers));
    fastify.get('/extract/metrics', extractHandlers.getMetrics.bind(extractHandlers));
    fastify.post('/extraction/drafts/:id/candidates/:i/promote', extractHandlers.promoteCandidate.bind(extractHandlers));
    fastify.post('/extraction/drafts/:id/candidates/:i/reject', extractHandlers.rejectCandidate.bind(extractHandlers));
    // W2-6 (OQ1 (ii), P3): same extractHandlers family, wiring beside the
    // promote/reject pair — NOT the legacy protocolHandlers block.
    fastify.post('/extraction/vendor-candidates/:recordId/semantic-draft', extractHandlers.semanticDraft.bind(extractHandlers));
  }

  // ============================================================================
  // AI Agent Routes (optional - requires aiHandlers)
  // ============================================================================

  const { aiHandlers } = options;

  if (aiHandlers) {
    fastify.post('/ai/draft-events', aiHandlers.draftEvents.bind(aiHandlers));
    fastify.post('/ai/draft-events/stream', aiHandlers.draftEventsStream.bind(aiHandlers));
    fastify.post('/ai/assist/stream', aiHandlers.assistStream.bind(aiHandlers));
    // SH-QC-1-OQ1: the server-side clear the UI Cancel leg needs — same
    // aiHandlers block, same bind pattern. The facade's own handler wins if
    // it provides one; the exported shared impl is the fallback so the route
    // exists on the shipped server regardless of facade composition (the
    // facade in server.ts implements the optional member by absence).
    fastify.post('/ai/shorthand/cancel', (aiHandlers.shorthandCancel ?? shorthandCancel).bind(aiHandlers));
    fastify.post('/ai/context/warm', aiHandlers.warmContext.bind(aiHandlers));
    fastify.get('/ai/context/warm/status', aiHandlers.warmContextStatus.bind(aiHandlers));
  }

  // Standalone ChatGPT-style chat — proxies to the configured OpenAI-compatible
  // /chat/completions stream (vLLM/llama.cpp) and forwards SSE deltas to the
  // client. Optional (requires chatHandlers) like every other handler family.
  const { chatHandlers } = options;

  if (chatHandlers) {
    fastify.post('/ai/chat/stream', chatHandlers.streamChat.bind(chatHandlers));
  }

  const { extractProtocolHandlers } = options;

  if (extractProtocolHandlers) {
    fastify.post('/ai/extract-protocol', extractProtocolHandlers.extractProtocol.bind(extractProtocolHandlers));
  }

  const { protocolBuilderHandlers } = options;

  if (protocolBuilderHandlers) {
    fastify.post('/protocol-builder/extract', protocolBuilderHandlers.extractProtocol.bind(protocolBuilderHandlers));
    fastify.get('/protocol-builder/extract-options', protocolBuilderHandlers.extractOptions.bind(protocolBuilderHandlers));
    fastify.post('/protocol-builder/extract-stream', protocolBuilderHandlers.extractProtocolStream.bind(protocolBuilderHandlers));
    fastify.post('/protocol-builder/redraft', protocolBuilderHandlers.redraft.bind(protocolBuilderHandlers));
    fastify.post('/protocol-builder/promote', protocolBuilderHandlers.promote.bind(protocolBuilderHandlers));
    fastify.post('/protocol-builder/export', protocolBuilderHandlers.exportProtocol.bind(protocolBuilderHandlers));
    fastify.post('/protocol-builder/extract-pdf-text', protocolBuilderHandlers.fetchPdfText.bind(protocolBuilderHandlers));
    fastify.post('/protocol-builder/draft', protocolBuilderHandlers.draft.bind(protocolBuilderHandlers));
    fastify.post('/protocols/derive-from-run', protocolBuilderHandlers.deriveFromRun.bind(protocolBuilderHandlers));
  }

  const { protocolPromotionHandlers } = options;
  if (protocolPromotionHandlers) {
    fastify.post('/protocols/promote-from-run', protocolPromotionHandlers.promoteFromRun.bind(protocolPromotionHandlers));
    fastify.post('/protocols/create-from-draft', protocolPromotionHandlers.createProtocolFromDraft.bind(protocolPromotionHandlers));
  }

  const { checkinHandlers } = options;

  if (checkinHandlers) {
    fastify.post('/runs/:runId/checkin', checkinHandlers.parseCheckin.bind(checkinHandlers));
    fastify.get('/runs/:runId/execution-events', checkinHandlers.getExecutionEvents.bind(checkinHandlers));
  }

  const { aiThreadHandlers } = options;
  if (aiThreadHandlers) {
    fastify.get('/ai/threads/:endpoint', aiThreadHandlers.getThread.bind(aiThreadHandlers));
    fastify.post('/ai/threads/:endpoint', aiThreadHandlers.appendMessage.bind(aiThreadHandlers));
    // L2-THREAD-SCOPED-1: the scope-filtered thread LIST (amendment A-3).
    // The literal `/threads` segment is a sibling of the `:endpoint` param
    // routes (distinct path shapes), so pathname-matched e2e stubs
    // (which match `/ai/threads/<endpoint>` exactly) are unaffected.
    fastify.get('/ai/threads/:endpoint/threads', aiThreadHandlers.listThreads.bind(aiThreadHandlers));
    fastify.post('/ai/threads/:endpoint/promote', aiThreadHandlers.promote.bind(aiThreadHandlers));
  }

  // L2-JOURNEY-CHECKPOINT-1: the persisted pending-intent checkpoint, beside the thread.
  // ONE prefix to call (the /ai/threads family): the handler delegates every write to the
  // PendingIntentStore (validation/version-compare/resume live in the store, never here).
  const { pendingIntentHandlers } = options;
  if (pendingIntentHandlers) {
    fastify.post('/ai/threads/:endpoint/checkpoints', pendingIntentHandlers.save.bind(pendingIntentHandlers));
    fastify.get('/ai/threads/:endpoint/checkpoints/:checkpointId', pendingIntentHandlers.load.bind(pendingIntentHandlers));
    fastify.post('/ai/threads/:endpoint/checkpoints/:checkpointId/resume', pendingIntentHandlers.resume.bind(pendingIntentHandlers));
    fastify.post('/ai/threads/:endpoint/checkpoints/:checkpointId/delta', pendingIntentHandlers.attachDelta.bind(pendingIntentHandlers));
  }

  const { jsonLdSearchHandlers } = options;
  if (jsonLdSearchHandlers) {
    fastify.post('/search/jsonld', jsonLdSearchHandlers.search.bind(jsonLdSearchHandlers));
    fastify.post('/search/jsonld/reindex', jsonLdSearchHandlers.reindex.bind(jsonLdSearchHandlers));
    fastify.post('/search/projects', jsonLdSearchHandlers.searchProjects.bind(jsonLdSearchHandlers));
  }

  // Graph Search Engine — single read-oriented query layer over the lab
  // graph (spec: specs/graph-search.md). Same engine backs the Find UI and the
  // lab.* MCP tools (§1.1).
  const { graphSearchHandlers } = options;
  if (graphSearchHandlers) {
    fastify.post('/search/graph', graphSearchHandlers.search.bind(graphSearchHandlers));
    fastify.get('/search/graph/capabilities', graphSearchHandlers.capabilities.bind(graphSearchHandlers));
    fastify.post('/search/graph/plan', graphSearchHandlers.plan.bind(graphSearchHandlers));
    fastify.post('/search/graph/collections', graphSearchHandlers.createCollection.bind(graphSearchHandlers));
    fastify.post('/search/graph/selections', graphSearchHandlers.createSelection.bind(graphSearchHandlers));
    fastify.post('/search/graph/context', graphSearchHandlers.context.bind(graphSearchHandlers));
    fastify.post('/search/graph/ai-context', graphSearchHandlers.aiContext.bind(graphSearchHandlers));
  }

  // Labware-definition search — backs the Add-to-deck dialog's lab-db tier
  // and the slash menu /l. Unions the vendored registry dir with record-store
  // labware-definition records and returns full hit payloads (topology,
  // capacity, render_hints, physical_geometry) so the client can place a
  // definition-driven instance without a second fetch. See
  // labwareDefinitionSearch.ts for dedupe/tokenization semantics.
  fastify.get('/labware-definitions/templates', async (_request, reply) => {
    const { hits, storeTier } = await searchLabwareDefinitions({ store: recordStore, registryOnly: true });
    const templates = hits.flatMap(hit => {
      const definition = hit.definitionId && registryDefinition(hit.definitionId);
      return definition ? [{ definition, local: storeTier.status === 'searched' ? hit.offerable : null }] : [];
    });
    return reply.send({ templates });
  });

  fastify.post('/labware-definitions/search', async (request, reply) => {
    const body = (request.body ?? {}) as { q?: string; limit?: number };
    const result = await searchLabwareDefinitions({
      store: recordStore,
      q: body.q,
      limit: body.limit,
    });
    return reply.send(result);
  });

  const { eventEditorFixHandlers } = options;
  if (eventEditorFixHandlers) {
    fastify.post(
      '/event-editor/fix/chat/stream',
      eventEditorFixHandlers.chatStream.bind(eventEditorFixHandlers),
    );
    fastify.post(
      '/event-editor/fix/synthesize-spec',
      eventEditorFixHandlers.synthesizeSpec.bind(eventEditorFixHandlers),
    );
    fastify.post(
      '/event-editor/fix/apply/stream',
      eventEditorFixHandlers.applyFixStream.bind(eventEditorFixHandlers),
    );
    fastify.post(
      '/event-editor/fix/jobs/apply',
      eventEditorFixHandlers.startApplyFixJob.bind(eventEditorFixHandlers),
    );
    fastify.get(
      '/event-editor/fix/health',
      eventEditorFixHandlers.health.bind(eventEditorFixHandlers),
    );
    fastify.get(
      '/event-editor/fix/jobs',
      eventEditorFixHandlers.listJobs.bind(eventEditorFixHandlers),
    );
    fastify.get(
      '/event-editor/fix/jobs/:id',
      eventEditorFixHandlers.getJob.bind(eventEditorFixHandlers),
    );
    fastify.get(
      '/event-editor/fix/jobs/:id/events/stream',
      eventEditorFixHandlers.streamJobEvents.bind(eventEditorFixHandlers),
    );
    fastify.post(
      '/event-editor/fix/jobs/:id/complete',
      eventEditorFixHandlers.completeJob.bind(eventEditorFixHandlers),
    );
    fastify.get(
      '/event-editor/fix/jobs/:id/spec',
      eventEditorFixHandlers.getJobSpec.bind(eventEditorFixHandlers),
    );
  }

  const { foundryJobHandlers } = options;
  if (foundryJobHandlers) {
    fastify.post(
      '/foundry/jobs',
      foundryJobHandlers.createJob.bind(foundryJobHandlers),
    );
    fastify.get(
      '/foundry/jobs',
      foundryJobHandlers.listJobs.bind(foundryJobHandlers),
    );
    fastify.get(
      '/foundry/jobs/tools',
      foundryJobHandlers.tools.bind(foundryJobHandlers),
    );
    fastify.get(
      '/foundry/jobs/:id',
      foundryJobHandlers.getJob.bind(foundryJobHandlers),
    );
    fastify.post(
      '/foundry/jobs/:id/continue',
      foundryJobHandlers.continueJob.bind(foundryJobHandlers),
    );
    fastify.post(
      '/foundry/jobs/:id/complete',
      foundryJobHandlers.completeJob.bind(foundryJobHandlers),
    );
  }

  const { aiRecordDraftHandlers } = options;

  if (aiRecordDraftHandlers) {
    fastify.post('/ai/draft-record', aiRecordDraftHandlers.draftRecord.bind(aiRecordDraftHandlers));
  }

  const { ingestionAIHandlers } = options;
  if (ingestionAIHandlers) {
    fastify.post('/ai/infer-source-kind', ingestionAIHandlers.inferSourceKind.bind(ingestionAIHandlers));
    fastify.post('/ai/suggest-ingestion-mapping', ingestionAIHandlers.suggestIngestionMapping.bind(ingestionAIHandlers));
    fastify.post('/ai/explain-ingestion-issue', ingestionAIHandlers.explainIngestionIssue.bind(ingestionAIHandlers));
  }

  const { aiIngestionHandlers } = options;
  if (aiIngestionHandlers) {
    fastify.post('/ai/analyze-ingestion', aiIngestionHandlers.analyzeIngestion.bind(aiIngestionHandlers));
  }

  const { humanStepsHandlers } = options;
  if (humanStepsHandlers) {
    fastify.post(
      '/extraction/human-steps/:vendorPdfId',
      humanStepsHandlers.generateHumanSteps.bind(humanStepsHandlers),
    );
  }

  const { materialAIHandlers } = options;
  if (materialAIHandlers) {
    fastify.post('/ai/draft-material', materialAIHandlers.draftMaterial.bind(materialAIHandlers));
    fastify.post('/ai/search-materials', materialAIHandlers.searchMaterials.bind(materialAIHandlers));
    fastify.post('/ai/review-material-composition', materialAIHandlers.reviewComposition.bind(materialAIHandlers));
    fastify.post('/ai/check-material-duplicate', materialAIHandlers.checkDuplicate.bind(materialAIHandlers));
  }

  // ============================================================================
  // Config Routes (optional - requires configHandlers)
  // ============================================================================

  const { configHandlers } = options;

  if (configHandlers) {
    fastify.get('/config', configHandlers.getConfig.bind(configHandlers));
    fastify.patch('/config', configHandlers.patchConfig.bind(configHandlers));
    fastify.post('/config/exa/test', configHandlers.testExaConfig.bind(configHandlers));
    fastify.post('/config/ai/test', configHandlers.testAiConfig.bind(configHandlers));
    fastify.get('/config/ai/profiles', configHandlers.listAiProfiles.bind(configHandlers));
    fastify.put('/config/ai/profiles/:name', configHandlers.saveAiProfile.bind(configHandlers));
    fastify.post('/config/ai/profiles/:name/activate', configHandlers.activateAiProfile.bind(configHandlers));
    fastify.delete('/config/ai/profiles/:name', configHandlers.deleteAiProfile.bind(configHandlers));
  }

  // ============================================================================
  // Protocol Routes (optional - requires protocolHandlers)
  // ============================================================================

  const { protocolHandlers } = options;

  if (protocolHandlers) {
    fastify.get('/protocol-context', protocolHandlers.getProtocolContext.bind(protocolHandlers));
    fastify.post('/protocol-actions/use-in-run', protocolHandlers.useProtocolInRun.bind(protocolHandlers));
    fastify.post('/protocol-actions/specialize-for-experiment', protocolHandlers.specializeForExperiment.bind(protocolHandlers));
    fastify.post('/protocol-actions/promote-to-project-template', protocolHandlers.promoteToProjectTemplate.bind(protocolHandlers));

    // Legacy endpoint - keeps backward compatibility
    fastify.post('/protocols/from-event-graph', protocolHandlers.saveFromEventGraph.bind(protocolHandlers));
    
    // New extraction-draft flow endpoints
    fastify.post('/extraction/protocols/draft', protocolHandlers.extractProtocolDraft.bind(protocolHandlers));
    fastify.post('/extraction/protocols/:draftId/promote', protocolHandlers.promoteProtocolDraft.bind(protocolHandlers));
    fastify.post('/extraction/vendor-pdfs/:vendorPdfId/draft', protocolHandlers.createVendorPdfDraft.bind(protocolHandlers));
    
    fastify.post('/protocols/import', protocolHandlers.importProtocolPdf.bind(protocolHandlers));
    fastify.post('/protocols/materials/compile', protocolHandlers.compileMaterialIntents.bind(protocolHandlers));
    fastify.post('/protocols/lab-review', protocolHandlers.reviewLabProtocol.bind(protocolHandlers));
    fastify.post('/protocols/:id/authoring-session', protocolHandlers.createAuthoringSession.bind(protocolHandlers));
    fastify.post('/protocols/:id/suggest-structure', protocolHandlers.suggestStructure.bind(protocolHandlers));
    fastify.post('/protocols/:id/apply-suggestions', protocolHandlers.applySuggestions.bind(protocolHandlers));
    fastify.get('/protocols/:id/load', protocolHandlers.loadProtocol.bind(protocolHandlers));
    fastify.post('/protocols/:id/bind', protocolHandlers.bindProtocol.bind(protocolHandlers));
  }

  // ============================================================================
  // Protocol IDE Routes (optional - requires protocolIdeHandlers)
  // ============================================================================

  const { protocolIdeHandlers } = options;

  if (protocolIdeHandlers) {
    fastify.get('/protocol-ide/foundry/status', protocolIdeHandlers.getFoundryStatus.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/foundry/reviews', protocolIdeHandlers.listFoundryReviews.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/foundry/:protocolId/:variant/review-context', protocolIdeHandlers.getFoundryReviewContext.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/foundry/:protocolId/:variant/event-graph', protocolIdeHandlers.getFoundryEventGraph.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/foundry/:protocolId/:variant/chat', protocolIdeHandlers.chatFoundryReview.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/foundry/:protocolId/:variant/inner-loop', protocolIdeHandlers.runFoundryInnerLoop.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/foundry/:protocolId/:variant/promote-draft', protocolIdeHandlers.promoteFoundryDraft.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/foundry/:protocolId/:variant/synthesize-spec', protocolIdeHandlers.synthesizeFoundrySpec.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/foundry/:protocolId/:variant/reject', protocolIdeHandlers.rejectFoundryReview.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/foundry/:protocolId/:variant/reopen', protocolIdeHandlers.reopenFoundryReview.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions', protocolIdeHandlers.createSession.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/stream', protocolIdeHandlers.createSessionStream.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/:sessionId/rerun', protocolIdeHandlers.rerunSession.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/:sessionId/draft-graph', protocolIdeHandlers.draftGraph.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/:sessionId/select-variant', protocolIdeHandlers.selectVariant.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/:sessionId/feedback', protocolIdeHandlers.submitFeedback.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/sessions/:sessionId/rolling-summary', protocolIdeHandlers.getRollingSummary.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/:sessionId/generate-issue-cards', protocolIdeHandlers.generateIssueCards.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/sessions/:sessionId/issue-cards', protocolIdeHandlers.getIssueCards.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/:sessionId/export-issue-cards', protocolIdeHandlers.exportIssueCards.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/:sessionId/reject-issue-cards', protocolIdeHandlers.rejectIssueCards.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/sessions/:sessionId/can-export', protocolIdeHandlers.canExport.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/sessions/:sessionId/overlay-summaries', protocolIdeHandlers.getOverlaySummaries.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/sessions/:sessionId/event-graph', protocolIdeHandlers.getEventGraph.bind(protocolIdeHandlers));
    fastify.get('/protocol-ide/curated-vendors', protocolIdeHandlers.getCuratedVendors.bind(protocolIdeHandlers));
    fastify.post('/protocol-ide/sessions/:sessionId/lab-context-override', protocolIdeHandlers.setProtocolIdeLabContextOverride.bind(protocolIdeHandlers));
  }

  // ============================================================================
  // Corpus Intake Routes (optional - requires protocolIntakeHandlers)
  // ============================================================================

  const { protocolIntakeHandlers } = options;

  if (protocolIntakeHandlers) {
    fastify.get('/protocol-ide/intake/trees', protocolIntakeHandlers.listTrees.bind(protocolIntakeHandlers));
    fastify.get('/protocol-ide/intake/trees/:treeId', protocolIntakeHandlers.getTree.bind(protocolIntakeHandlers));
    fastify.get('/protocol-ide/intake/review/:artifactId', protocolIntakeHandlers.getReviewByArtifact.bind(protocolIntakeHandlers));
    fastify.post('/protocol-ide/intake/refresh', protocolIntakeHandlers.refreshTrees.bind(protocolIntakeHandlers));
    fastify.post('/protocol-ide/intake/trees/:treeId/realize', protocolIntakeHandlers.realizeBranch.bind(protocolIntakeHandlers));
    fastify.post('/protocol-ide/intake/proposals/:proposalId/prompt', protocolIntakeHandlers.setProposalPrompt.bind(protocolIntakeHandlers));
    fastify.post('/protocol-ide/intake/proposals/:proposalId/redraft', protocolIntakeHandlers.redraftProposal.bind(protocolIntakeHandlers));
  }

  // ============================================================================
  // Planned Run Routes (optional - requires plannedRunHandlers)
  // ============================================================================

  const { plannedRunHandlers } = options;

  if (plannedRunHandlers) {
    fastify.post('/runs/from-local-protocol', plannedRunHandlers.createFromLocalProtocol.bind(plannedRunHandlers));
    fastify.post('/runs/:id/bindings', plannedRunHandlers.updateBindings.bind(plannedRunHandlers));
    fastify.post('/runs/:id/protocols', plannedRunHandlers.attachProtocol.bind(plannedRunHandlers));
    fastify.delete('/runs/:id/protocols/:protocolId', plannedRunHandlers.detachProtocol.bind(plannedRunHandlers));
    fastify.get('/runs/:id/role-binding-proposals', plannedRunHandlers.getRoleBindingProposals.bind(plannedRunHandlers));
    fastify.post('/runs/:id/sample-map', plannedRunHandlers.setSampleMap.bind(plannedRunHandlers));
    fastify.post('/runs/:id/compile', plannedRunHandlers.compileRunPlan.bind(plannedRunHandlers));
    fastify.post('/runs/:id/plan-graph', plannedRunHandlers.buildPlanGraph.bind(plannedRunHandlers));
  }

  // ============================================================================
  // Component Graph Routes (optional - requires componentHandlers)
  // ============================================================================

  const { componentHandlers } = options;

  if (componentHandlers) {
    fastify.post('/components', componentHandlers.createComponent.bind(componentHandlers));
    fastify.get('/components', componentHandlers.listComponents.bind(componentHandlers));
    fastify.get('/components/:id', componentHandlers.getComponent.bind(componentHandlers));
    fastify.put('/components/:id', componentHandlers.updateComponent.bind(componentHandlers));
    fastify.post('/components/:id/publish', componentHandlers.publishComponent.bind(componentHandlers));
    fastify.post('/components/:id/instantiate', componentHandlers.instantiateComponent.bind(componentHandlers));
    fastify.get('/components/instances/:id/status', componentHandlers.componentInstanceStatus.bind(componentHandlers));
    fastify.post('/components/instances/:id/upgrade', componentHandlers.upgradeComponentInstance.bind(componentHandlers));
    fastify.post('/components/suggest-from-event-graph', componentHandlers.suggestFromEventGraph.bind(componentHandlers));
  }

  // ============================================================================
  // Execution Pipeline Routes (optional - requires executionHandlers)
  // ============================================================================

  const { executionHandlers } = options;

  if (executionHandlers) {
    // Default ON for local/dev usage. Set CL_FEATURE_EXECUTION_PLANNING=0/false to disable explicitly.
    const executionPlanningEnabled =
      process.env['CL_FEATURE_EXECUTION_PLANNING'] !== '0' &&
      process.env['CL_FEATURE_EXECUTION_PLANNING'] !== 'false';
    fastify.get('/execution/adapters', executionHandlers.listAdapters.bind(executionHandlers));
    fastify.get('/execution/health/adapters', executionHandlers.getAdapterHealth.bind(executionHandlers));
    fastify.get('/execution/sidecar/contracts', executionHandlers.listSidecarContracts.bind(executionHandlers));
    fastify.get('/execution/sidecar/contracts/diagnostics', executionHandlers.sidecarContractDiagnostics.bind(executionHandlers));
    fastify.get('/execution/sidecar/contracts/examples', executionHandlers.listSidecarContractExamples.bind(executionHandlers));
    fastify.post('/execution/sidecar/contracts/self-test', executionHandlers.sidecarContractSelfTest.bind(executionHandlers));
    fastify.post('/execution/sidecar/contracts/self-test/persist', executionHandlers.sidecarContractSelfTestPersist.bind(executionHandlers));
    fastify.post('/execution/sidecar/contracts/validate', executionHandlers.validateSidecarContract.bind(executionHandlers));
    fastify.post('/execution/sidecar/contracts/validate-batch', executionHandlers.validateSidecarContractBatch.bind(executionHandlers));
    fastify.post('/execution/sidecar/contracts/gate', executionHandlers.sidecarContractGate.bind(executionHandlers));
    fastify.get('/execution/failure-runbook', executionHandlers.getFailureRunbook.bind(executionHandlers));
    fastify.get('/execution/incidents', executionHandlers.listIncidents.bind(executionHandlers));
    fastify.post('/execution/incidents/scan', executionHandlers.scanIncidents.bind(executionHandlers));
    fastify.post('/execution/incidents/:id/ack', executionHandlers.acknowledgeIncident.bind(executionHandlers));
    fastify.post('/execution/incidents/:id/resolve', executionHandlers.resolveIncident.bind(executionHandlers));
    fastify.get('/execution/incidents/summary', executionHandlers.incidentSummary.bind(executionHandlers));
    fastify.get('/execution/incidents/worker/status', executionHandlers.incidentWorkerStatus.bind(executionHandlers));
    fastify.post('/execution/incidents/worker/start', executionHandlers.startIncidentWorker.bind(executionHandlers));
    fastify.post('/execution/incidents/worker/takeover', executionHandlers.takeoverIncidentWorker.bind(executionHandlers));
    fastify.post('/execution/incidents/worker/stop', executionHandlers.stopIncidentWorker.bind(executionHandlers));
    fastify.post('/execution/incidents/worker/run-once', executionHandlers.runIncidentWorkerOnce.bind(executionHandlers));
    fastify.get('/execution/capabilities', executionHandlers.getCapabilities.bind(executionHandlers));
    fastify.get('/execution/parameters/schema', executionHandlers.getExecutionParameterSchemas.bind(executionHandlers));
    fastify.post('/execution/parameters/validate', executionHandlers.validateExecutionParameters.bind(executionHandlers));
    if (executionPlanningEnabled) {
      fastify.post('/execution-plans/validate', executionHandlers.validateExecutionPlan.bind(executionHandlers));
      fastify.post('/execution-plans/:id/emit', executionHandlers.emitExecutionPlan.bind(executionHandlers));
    }
    fastify.post('/execution-tasks/claim', executionHandlers.claimExecutionTasks.bind(executionHandlers));
    fastify.post('/execution-tasks/:id/heartbeat', executionHandlers.heartbeatExecutionTask.bind(executionHandlers));
    fastify.post('/execution-tasks/:id/logs', executionHandlers.appendExecutionTaskLogs.bind(executionHandlers));
    fastify.post('/execution-tasks/:id/status', executionHandlers.updateExecutionTaskStatus.bind(executionHandlers));
    fastify.post('/execution-tasks/:id/complete', executionHandlers.completeExecutionTask.bind(executionHandlers));
    fastify.get('/execution-runs', executionHandlers.listExecutionRuns.bind(executionHandlers));
    fastify.get('/execution-runs/latest', executionHandlers.getLatestExecutionRun.bind(executionHandlers));
    fastify.get('/execution-runs/:id', executionHandlers.getExecutionRun.bind(executionHandlers));
    fastify.get('/execution-runs/:id/event-graph', executionHandlers.getExecutionRunEventGraph.bind(executionHandlers));
    fastify.get('/execution-runs/:id/timeline', executionHandlers.getExecutionRunTimeline.bind(executionHandlers));
    fastify.get('/execution-runs/:id/evidence', executionHandlers.getExecutionRunEvidence.bind(executionHandlers));
    fastify.get('/execution-runs/:id/reality', executionHandlers.getExecutionRunReality.bind(executionHandlers));
    fastify.get('/execution-runs/:id/status', executionHandlers.getExecutionRunStatus.bind(executionHandlers));
    fastify.get('/execution-runs/:id/lineage', executionHandlers.getExecutionRunLineage.bind(executionHandlers));
    fastify.post('/execution-runs/:id/retry', executionHandlers.retryExecutionRun.bind(executionHandlers));
    fastify.post('/execution-runs/:id/resolve', executionHandlers.resolveExecutionRun.bind(executionHandlers));
    fastify.post('/execution-runs/:id/remediation-decisions', executionHandlers.recordExecutionRunRemediationDecision.bind(executionHandlers));
    fastify.post('/execution-runs/:id/deviations', executionHandlers.recordExecutionRunDeviation.bind(executionHandlers));
    fastify.post('/execution-runs/:id/observations', executionHandlers.recordExecutionRunObservation.bind(executionHandlers));
    fastify.post('/execution-runs/:id/cancel', executionHandlers.cancelExecutionRun.bind(executionHandlers));
    fastify.get('/execution/poller/status', executionHandlers.pollerStatus.bind(executionHandlers));
    fastify.get('/execution/workers/leases', executionHandlers.workerLeases.bind(executionHandlers));
    fastify.get('/execution/ops/snapshot', executionHandlers.getOpsSnapshot.bind(executionHandlers));
    fastify.post('/execution/poller/start', executionHandlers.startPoller.bind(executionHandlers));
    fastify.post('/execution/poller/takeover', executionHandlers.takeoverPoller.bind(executionHandlers));
    fastify.post('/execution/poller/stop', executionHandlers.stopPoller.bind(executionHandlers));
    fastify.post('/execution/poller/poll-once', executionHandlers.pollOnce.bind(executionHandlers));
    fastify.get('/execution/retry-worker/status', executionHandlers.retryWorkerStatus.bind(executionHandlers));
    fastify.post('/execution/retry-worker/start', executionHandlers.startRetryWorker.bind(executionHandlers));
    fastify.post('/execution/retry-worker/takeover', executionHandlers.takeoverRetryWorker.bind(executionHandlers));
    fastify.post('/execution/retry-worker/stop', executionHandlers.stopRetryWorker.bind(executionHandlers));
    fastify.post('/execution/retry-worker/run-once', executionHandlers.runRetryWorkerOnce.bind(executionHandlers));
    fastify.post('/execution/recovery/reconcile', executionHandlers.reconcileRecovery.bind(executionHandlers));
    // Execution state API — used by the Event Editor execution view
    fastify.get('/execution/run/:runId/state', executionHandlers.getExecutionState.bind(executionHandlers));
    fastify.put('/execution/run/:runId/event/:eventId/state', executionHandlers.updateExecutionState.bind(executionHandlers));
    fastify.post('/execution/run/:runId/deviation', executionHandlers.captureDeviation.bind(executionHandlers));
    fastify.put('/execution/run/:runId/current-step', executionHandlers.setCurrentStep.bind(executionHandlers));
    fastify.post('/execution-runs/:id/materialize', executionHandlers.materializeExecutionRun.bind(executionHandlers));
    fastify.post('/execution/orchestrate', executionHandlers.orchestrateExecution.bind(executionHandlers));
    fastify.post('/measurements/validate-parser', executionHandlers.validateMeasurementParser.bind(executionHandlers));
    fastify.post('/planned-runs', executionHandlers.createPlannedRun.bind(executionHandlers));
    fastify.get('/planned-runs/:id', executionHandlers.getPlannedRun.bind(executionHandlers));
    fastify.get('/planned-runs/:id/logs', executionHandlers.listPlannedRunLogs.bind(executionHandlers));
    fastify.post('/planned-runs/:id/compile', executionHandlers.compilePlannedRun.bind(executionHandlers));
    fastify.get('/robot-plans/:id', executionHandlers.getRobotPlan.bind(executionHandlers));
    fastify.get('/robot-plans/:id/status', executionHandlers.getRobotPlanStatus.bind(executionHandlers));
    fastify.get('/robot-plans/:id/logs', executionHandlers.listRobotPlanLogs.bind(executionHandlers));
    fastify.get('/robot-plans/:id/artifact', executionHandlers.getRobotPlanArtifact.bind(executionHandlers));
    fastify.post('/robot-plans/:id/execute', executionHandlers.executeRobotPlan.bind(executionHandlers));
    fastify.post('/robot-plans/:id/cancel', executionHandlers.cancelRobotPlan.bind(executionHandlers));
  }

  // ============================================================================
  // Measurement Routes (optional - requires measurementHandlers)
  // ============================================================================

  const { measurementHandlers } = options;

  if (measurementHandlers) {
    fastify.post('/measurements/upload-raw', measurementHandlers.uploadRawMeasurementFile.bind(measurementHandlers));
    fastify.post('/measurements/ingest', measurementHandlers.ingestMeasurement.bind(measurementHandlers));
    fastify.post('/measurements/appliance-jobs/execute', measurementHandlers.executeInstrumentApplianceJob.bind(measurementHandlers));
    fastify.post('/measurements/active-read', measurementHandlers.activeReadMeasurement.bind(measurementHandlers));
    fastify.get('/measurements/active-read/schema', measurementHandlers.getActiveReadSchemas.bind(measurementHandlers));
    fastify.post('/measurements/active-read/validate', measurementHandlers.validateActiveRead.bind(measurementHandlers));
    fastify.get('/measurements/:id', measurementHandlers.getMeasurement.bind(measurementHandlers));
    fastify.get('/measurements/:id/well/:well', measurementHandlers.getMeasurementWell.bind(measurementHandlers));
    fastify.post('/plate-maps/export', measurementHandlers.exportPlateMap.bind(measurementHandlers));
    fastify.post('/plate-maps/map-return', measurementHandlers.mapReturnData.bind(measurementHandlers));
  }

  // ============================================================================
  // Bio-Source Proxy Routes (optional - requires biosourceHandlers)
  // ============================================================================

  const { biosourceHandlers } = options;

  if (biosourceHandlers) {
    fastify.get('/biosource/:source/search', biosourceHandlers.search.bind(biosourceHandlers));
    fastify.get('/biosource/:source/fetch', biosourceHandlers.fetch.bind(biosourceHandlers));
  }

  // ============================================================================
  // Knowledge Extraction AI Routes (optional - requires knowledgeAIHandlers)
  // ============================================================================

  const { knowledgeAIHandlers } = options;

  if (knowledgeAIHandlers) {
    fastify.post('/ai/extract-knowledge', knowledgeAIHandlers.extractKnowledge.bind(knowledgeAIHandlers));
    fastify.post('/ai/extract-knowledge/stream', knowledgeAIHandlers.extractKnowledgeStream.bind(knowledgeAIHandlers));
  }

  // ============================================================================
  // Readiness Routes (optional - requires readinessHandlers)
  // ============================================================================

  const { readinessHandlers } = options;

  if (readinessHandlers) {
    fastify.get('/execution/readiness', readinessHandlers.getReadinessReport.bind(readinessHandlers));
  }

  // ============================================================================
  // Procurement Routes (optional - requires procurementHandlers)
  // ============================================================================

  const { procurementHandlers } = options;

  if (procurementHandlers) {
    fastify.post('/planned-runs/:id/procurement/draft', procurementHandlers.generateProcurementDraft.bind(procurementHandlers));
  }

  // ============================================================================
  // Prompt Template Routes (optional - requires promptTemplateHandlers)
  // ============================================================================

  const { promptTemplateHandlers } = options;

  if (promptTemplateHandlers) {
    fastify.get('/prompt-templates/:id', promptTemplateHandlers.getPromptTemplate.bind(promptTemplateHandlers));
  }

  // ============================================================================
  // Ontology Term Routes (optional - requires ontologyTermHandlers)
  // ============================================================================

  const { ontologyTermHandlers } = options;

  if (ontologyTermHandlers) {
    fastify.get('/ontology-terms/lookup', ontologyTermHandlers.getOntologyTerm.bind(ontologyTermHandlers));
  }

  // ============================================================================
  // Compound Class Registry Routes (L2-GC-PEAK-NAMING-1, u4surface)
  // ============================================================================
  // Read-only served surface for the compound-class registry (schema/
  // registry/compound-classes): the consuming side is the /registry "Compounds"
  // tab, whose candidates resolve labels through GET /ontology-terms/lookup.
  // The registry loader is stateless per process; list() re-reads from its
  // in-memory cache (the /Compounds tab's reload requirement is a re-render of
  // this stateless read — no persistence). Shape copied from the inline-route
  // precedent above (GET /journey/capabilities): 200 WITH a named diagnostic on
  // failure, never a 500 and never a silently empty list.
  fastify.get('/compound-classes', async () => {
    try {
      return { classes: getCompoundClassRegistry().list() };
    } catch (error) {
      // Absent/unreadable registry directory: an empty list WITH a named
      // diagnostic (same contract as /journey/capabilities).
      return {
        classes: [],
        diagnostics: [
          `compound-class registry: ${error instanceof Error ? error.message : String(error)}`,
        ],
      };
    }
  });

  // ============================================================================
  // Verb Action Map Routes (optional - requires verbActionMapHandlers)
  // ============================================================================

  const { verbActionMapHandlers } = options;

  if (verbActionMapHandlers) {
    fastify.get('/verb-action-map/lookup', verbActionMapHandlers.getVerbActionMapping.bind(verbActionMapHandlers));
  }

  // ============================================================================
  // Predicate Registry
  // ============================================================================

  const { predicatesHandlers } = options;
  if (predicatesHandlers) {
    fastify.get('/predicates', predicatesHandlers.listPredicates.bind(predicatesHandlers));
  }

  // ============================================================================
  // Per-study Workspace State (sidecar YAML for the event-editor workspace)
  // ============================================================================

  const { workspaceHandlers } = options;
  if (workspaceHandlers) {
    fastify.get('/studies/:studyId/workspace', workspaceHandlers.getWorkspace);
    fastify.put('/studies/:studyId/workspace', workspaceHandlers.putWorkspace);
  }

  // ============================================================================
  // Artifact Blob (binary file referenced by an artifact record)
  // ============================================================================

  const { artifactBlobHandlers } = options;
  if (artifactBlobHandlers) {
    fastify.get(
      '/studies/:studyId/artifacts/:artifactId/blob',
      artifactBlobHandlers.getArtifactBlob,
    );
  }

  // Free-floating vendor-pdf blobs (no study scope) — serve the stored PDF
  // bytes so the review surface's pdfjs can fetch them.
  // DOCINGEST-B B3: the page-image route for image-kind records — the kept
  // page images (per-record page dir) the review pane renders.
  const { vendorPdfBlobHandlers } = options;
  if (vendorPdfBlobHandlers) {
    fastify.get(
      '/vendor-pdfs/:recordId/pdf',
      vendorPdfBlobHandlers.getVendorPdfBlob,
    );
    fastify.get(
      '/vendor-pdfs/:recordId/page/:pageNumber',
      vendorPdfBlobHandlers.getPageImage,
    );
  }

  // ============================================================================
  // Corpus Service bridge (THE MOAT) — optional - requires corpusHandlers
  // The SPA cannot reach the appliance-local corpus service directly; this
  // endpoint is the server-side proxy. Best-effort, never throws.
  // ============================================================================

  const { corpusHandlers } = options;
  if (corpusHandlers) {
    fastify.post('/corpus/entries', corpusHandlers.saveCorpusEntry.bind(corpusHandlers));
  }

  // ============================================================================
  // Storage device routes (optional - requires storageHandlers)
  // Browse only touches storage metadata; it never pulls bytes into git.
  // ============================================================================
  const { storageHandlers, gcPreviewHandlers } = options;
  if (storageHandlers) {
    fastify.get('/storage/devices', storageHandlers.listDevices.bind(storageHandlers));
    fastify.get('/storage/devices/:id/browse', storageHandlers.browse.bind(storageHandlers));
    fastify.post('/storage/acquire', storageHandlers.acquire.bind(storageHandlers));
  }
  if (gcPreviewHandlers) {
    fastify.get('/gc/trace', gcPreviewHandlers.getTrace.bind(gcPreviewHandlers));
    fastify.post('/gc/preview-integration', gcPreviewHandlers.previewIntegration.bind(gcPreviewHandlers));
    fastify.get('/gc/baseline-methods', gcPreviewHandlers.baselineMethods.bind(gcPreviewHandlers));
    fastify.post('/gc/baseline-preview', gcPreviewHandlers.baselinePreview.bind(gcPreviewHandlers));
  }

  // ============================================================================
  // Analysis record routes (optional - requires analysisHandlers)
  // ============================================================================
  const { analysisHandlers } = options;
  if (analysisHandlers) {
    fastify.get('/analysis-revisions', analysisHandlers.listRevisions.bind(analysisHandlers));
    fastify.post('/analysis-revisions', analysisHandlers.createRevision.bind(analysisHandlers));
    fastify.post('/analysis-revisions/draft', analysisHandlers.draftRevision.bind(analysisHandlers));
    fastify.get('/analysis-revisions/:id', analysisHandlers.getRevision.bind(analysisHandlers));
    fastify.get('/analysis-runs', analysisHandlers.listRuns.bind(analysisHandlers));
    fastify.post('/analysis-runs', analysisHandlers.createRun.bind(analysisHandlers));
    fastify.get('/analysis-runs/:id', analysisHandlers.getRun.bind(analysisHandlers));
    fastify.post('/analysis-runs/:id/execute', analysisHandlers.executeRun.bind(analysisHandlers));
    fastify.post('/analysis-artifacts/:id/promote', analysisHandlers.promoteArtifactHandler.bind(analysisHandlers));
    // GC-10 OQ-1(a) — read-only content route beside its promote sibling.
    // GET-only: no POST/PUT/DELETE is registered for this path.
    fastify.get('/analysis-artifacts/:id/content', analysisHandlers.getArtifactContent.bind(analysisHandlers));
  }
}
