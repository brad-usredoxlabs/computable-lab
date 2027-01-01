import { UseJournal } from './governance/use/Journal.js'
import { Reliance } from './governance/use/Reliance.js'
import { registerUse } from './governance/use/Routes.js'
import { requestScope } from './governance/use/Inspection.js'
import { checkWrite } from './governance/use/Gate.js'
import { verifyPassword } from './security/CredentialStore.js';
import { Ledger } from './integrity/Ledger.js';
import { Boundary } from './integrity/Boundary.js';
import { PolicyBook } from './governance/PolicyBook.js';
import { registerGovernance } from "./governance/Workspace.js";
import { reportValidation } from './ai/inferenceDiagnostics.js';
import {PaperClaimDrafts} from './knowledge/paper/PaperClaimDraft.js';
import {PaperSourceWorkbench} from './knowledge/paper/PaperSourceWorkbench.js';
import {paperExtractor,type PaperExtractor} from './knowledge/paper/PaperClaimExtraction.js';
import {installReadActorHook} from './security/ReadActorHook.js';
import {SourceReadService} from './security/SourceReadService.js';
import type {GraphProjectionService} from './graph-query/GraphProjectionService.js';
import { installHttpDecisions } from './transactions/httpDecisions.js';
import {createCompositionProposer} from './agent-runtime/CompositionProposer.js';
import type {CompositionProposer} from './agent-runtime/compositionTypes.js';
import {discoverComponents} from './agent-runtime/ComponentCatalogue.js';
import { registerDraftRoutes } from './drafts/draftRoutes.js';
import {registerSourceRetrievalRoutes} from './api/routes/source-retrieval.js';
import {registerKnowledgeLoop} from './api/routes/knowledge-loop.js';
import {registerPaperIntakeRoutes} from './api/routes/paper-intake.js';
import {HistoricalRecovery} from './provenance/HistoricalRecovery.js';
import { registerVendorProductIntakeRoutes } from './vendor-products/routes.js';
import { registerGcReviewRoutes } from './analysis/GcReview.js';
import { sequenceConfig } from './sequences/sequenceRuntime.js';
import { sequenceActionPromptSchema } from './sequences/sequenceIntent.js';
import { registerSequenceRoutes } from './sequences/sequenceRoutes.js';
import type { OligoAiReadClient } from './sequences/oligoOrderAiRead.js';
/**
 * Server entry point for computable-lab API.
 * 
 * This module:
 * - Initializes all components (schemas, validator, lint engine, store)
 * - Creates Fastify server with routes
 * - Provides both programmatic API and CLI usage
 */

import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { isAbsolute, resolve, join } from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';

import { SchemaRegistry, createSchemaRegistry } from './schema/SchemaRegistry.js';
import { loadAllSchemas } from './schema/SchemaLoader.js';
import { makeGetSchemaProperties } from './schema/composedProperties.js';
import { AjvValidator, createValidator } from './validation/AjvValidator.js';
import { LintEngine, createLintEngine } from './lint/LintEngine.js';
import { loadAllLintSpecs } from './lint/LintSpecLoader.js';
import { PredicateRegistry, loadPredicateRegistry } from './registry/PredicateRegistry.js';
import { KindLifecycleRegistry, loadKindLifecycleRegistry, collectKnownKinds } from './registry/KindLifecycleRegistry.js';
import { createRepoAdapter, isGitRepoAdapter } from './repo/createRepoAdapter.js';
import type { RepoAdapter } from './repo/types.js';
import { RecordStoreImpl } from './store/RecordStoreImpl.js';
import { resolveSeedRecordsDir } from './index/seedRecordsDir.js';
import { createEmbeddedDefaultRepositoryConfig, loadConfig, getDefaultRepository } from './config/loader.js';
import { DEFAULT_CONFIG as DEFAULT_APP_CONFIG, type AppConfig, type RepositoryConfig, resolveAiProfile } from './config/types.js';
import {
  createRecordHandlers,
  createSchemaHandlers,
  createValidationHandlers,
  createGitHandlers,
  createTreeHandlers,
  createLibraryHandlers,
  createOntologyHandlers,
  createResolveHandlers,
  createVocabHandlers,
  createAIHandlers,
  createDeterministicOnlyAIHandlers,
  createGatewayAIHandlers,
  createGatewayKnowledgeAIHandlers,
  createGatewayIngestionAIHandlers,
  createGatewayMaterialAIHandlers,
  createGatewayAiRecordDraftHandlers,
  createGatewayEventEditorFixHandlers,
  createEventEditorFixHandlers,
  createMetaHandlers,
  ConfigHandlers,
  createIdentityHandlers,
  createAuthHandlers,
  createProtocolHandlers,
  createComponentHandlers,
  createExecutionHandlers,
  createMeasurementHandlers,
  createBiosourceHandlers,
  createKnowledgeAIHandlers,
  createTagHandlers,
  createMaterialPrepHandlers,
  createMaterialLifecycleHandlers,
  createSemanticsHandlers,
  createPlatformHandlers,
  createLabSettingsHandlers,
  createLifecycleHandlers,
  createSignatureHandlers,
  createVendorSearchHandlers,
  createVendorDocumentHandlers,
  createVendorExaHandlers,
  createChemistryHandlers,
  createIngestionHandlers,
  createRunWorkspaceHandlers,
  createRunSheetHandlers,
  createRecordSearchHandlers,
  createOntologyTermHandlers,
  createVerbActionMapHandlers,
  createFoundryJobHandlers,
  createMaterialProfileHandlers,
  createExtractProtocolHandlers,
  createProtocolBuilderHandlers,
  createCheckinHandlers,
} from './api/handlers/index.js';
import { createLocalOboProvider, createResolveSpineFromContext, createCompileOntologyResolver, createResolveSpine, createTermProvider, createRecordProvider } from './resolve/index.js';
import { warmLocalOboSources } from './resolve/providers/localObo.js';
import { buildResidentContext } from './ai/residentContext.js';
import { createIngestionAIHandlers } from './api/handlers/IngestionAIHandlers.js';
import { createSpecSheetHandlers } from './api/handlers/SpecSheetHandlers.js';
import { createInventoryShelfHandlers } from './api/handlers/InventoryShelfHandlers.js';
import { createMaterialAIHandlers } from './api/handlers/MaterialAIHandlers.js';
import { createAiIngestionHandlers } from './api/handlers/AiIngestionHandlers.js';
import { createHumanStepsHandlers, type HumanStepsHandlers } from './api/handlers/HumanStepsHandlers.js';
import { createProtocolIdeHandlers } from './api/handlers/ProtocolIdeHandlers.js';
import { createProtocolIntakeHandlers } from './api/handlers/ProtocolIntakeHandlers.js';
import { createPlannedRunHandlers } from './api/handlers/PlannedRunHandlers.js';
import { conversationProjectSource } from './agent-runtime/ConversationProject.js';
import { createAiThreadHandlers } from './api/handlers/AiThreadHandlers.js';
import { createPendingIntentHandlers } from './api/handlers/PendingIntentHandlers.js';
import { createCorpusHandlers } from './api/handlers/CorpusHandlers.js';
import { createStorageHandlers } from './api/handlers/StorageHandlers.js';
import { createGcPreviewHandlers } from './api/handlers/GcPreviewHandlers.js';
import { createAnalysisHandlers } from './api/handlers/AnalysisHandlers.js';
import { AiThreadStore } from './ai-threads/index.js';
import {ActionProvenanceService} from './provenance/ActionProvenanceService.js';
import { CreationJourneyCheckpoint } from './ai-threads/CreationJourneyCheckpoint.js';
import type { MaterialTaskCompile } from './agent-runtime/MaterialTaskService.js';
import { ChatTaskService } from './agent-runtime/ChatTaskService.js';
import { JsonLdIndex } from './jsonld-index/index.js';
import { JsonLdProjector } from './jsonld/JsonLdProjector.js';
import { createJsonLdSearchHandlers } from './api/handlers/JsonLdSearchHandlers.js';
import { createGraphSearchHandlers } from './api/handlers/GraphSearchHandlers.js';
import {createSourceRetrievalService,type SourceRetrievalService} from './retrieval/SourceRetrievalService.js';
import { createGraphQueryService, type GraphQueryService } from './graph-query/service.js';
import { seedBiologicalTerms } from './terms/seedBiologicalTerms.js';
import { ensureSeedProtocols } from './protocols/seedProtocols.js';
import { ensureScratchStudy } from './workspace/ensureScratchStudy.js';
import { IndexManager, createIndexManager } from './index/index.js';
import { createUISpecLoader, loadAllUISpecs, type UISpecLoader } from './ui/UISpecLoader.js';
import { reloadSchemaSurface } from './config/reloadSchemaSurface.js';
import { createUIHandlers } from './api/handlers/UIHandlers.js';
import { ChatHandlers } from './api/handlers/ChatHandlers.js';
import { registerRoutes } from './api/routes.js';
import type { ServerConfig } from './api/types.js';
import { resolveGitHubIdentity, type ResolvedIdentity } from './identity/GitHubIdentity.js';
import { createMcpServer, mcpPlugin } from './mcp/index.js';
import {
  ToolRegistry,
  createInferenceClient,
  createToolBridge,
  createAgentOrchestrator,
  testInferenceEndpoint,
  RunContextAssembler,
} from './ai/index.js';
import { createRunDraftHandlers, createRunWarmRequester } from './api/handlers/RunDraftHandlers.js';
import { ChatWarmup, verifiedChatBackend } from './ai/warm/ChatWarmup.js';
import { registerChatWarmRoutes } from './ai/warm/chatWarmRoutes.js';
import { createPromptWarmupManager } from './ai/warm/PromptWarmupManager.js';
import { createLlamaCacheClient } from './ai/warm/LlamaCacheClient.js';
import { createActivityTracker, withActivityTracking } from './ai/warm/InferenceActivityTracker.js';
import { createRelatedRecordsHandlers } from './api/handlers/RelatedRecordsHandlers.js';
import { createAiRecordDraftHandlers } from './api/handlers/AiRecordDraftHandlers.js';
import { createReadinessHandlers } from './api/handlers/ReadinessHandlers.js';
import { createExtractHandlers } from './api/handlers/ExtractHandlers.js';
import { resolveSemanticPassInference, runSemanticFamilyPass, type SemanticPassRunner } from './ingestion/vendor-protocol/SemanticFamilyPass.js';
import { schemaContext } from './extract/prompts/schemaContext.js';
import { loadExtractionPrompt } from './extract/prompts/loader.js';
import { createProcurementHandlers } from './api/handlers/ProcurementHandlers.js';
import { createPromptTemplateHandlers } from './api/handlers/PromptTemplateHandlers.js';
import { createPredicatesHandlers } from './api/handlers/PredicatesHandlers.js';
import { createWorkspaceHandlers } from './api/handlers/WorkspaceHandlers.js';
import { createArtifactBlobHandlers } from './api/handlers/ArtifactBlobHandlers.js';
import { createVendorPdfBlobHandlers } from './api/handlers/VendorPdfBlobHandlers.js';
import { getOntologyTermRegistry } from './registry/OntologyTermRegistry.js';
import { getVerbActionMap } from './registry/VerbActionMapRegistry.js';
import { ExtractionRunnerService } from './extract/ExtractionRunnerService.js';
import { ExtractionMetrics } from './extract/ExtractionMetrics.js';
import { OpenAICompatibleExtractor } from './extract/OpenAICompatibleExtractor.js';
import { MentionCandidatePopulator } from './extract/MentionCandidatePopulator.js';
import { findMatchingLibraryExtractor } from './extract/LibraryExtractorMatcher.js';
import type { AIHandlers } from './api/handlers/AIHandlers.js';
import type { KnowledgeAIHandlers } from './api/handlers/KnowledgeAIHandlers.js';
import type { AiRecordDraftHandlers } from './api/handlers/AiRecordDraftHandlers.js';
import { loadPlatformRegistry } from './platform-registry/YamlPlatformRegistryLoader.js';
import type { PlatformRegistry } from './platform-registry/PlatformRegistry.js';
import { ArtifactBlobStore, LegacyArtifactBlobStore, createArtifactBlobStoreRecorder } from './ingestion/ArtifactBlobStore.js';
import { LifecycleEngine, loadLifecyclesFromDir } from './lifecycle/index.js';
import { PolicyBundleService } from './policy/PolicyBundleService.js';
import { planningDefinitions } from './registry/labwareTemplates.js';
import { createLabwareDefinitionLookup, createLabwareLookup } from './ai/compiler/labwareLookup.js';
import { loadDefaultSurfacesRegistry } from './surfaces/surfaces.js';
import { createLedgerQueryHost } from './workspace-session/ledgerQuery.js';
import { journalPolicyPath } from './workspace-session/WorkstateJournal.js';
import { canonicalReadStore, loadWorkstateTabKindMapping } from './drafts/workstateCompile.js';
import { runChatbotCompile } from './ai/runChatbotCompile.js';
import type { ExtractorAdapter } from './extract/ExtractorAdapter.js';
import { LocalIdentityService, LOCAL_ADMIN_USER_ID } from './security/LocalIdentityService.js';
import { RoleResolver } from './security/RoleResolver.js';
import { AuditEventService } from './governance/AuditEventService.js';
import { CredentialStore } from './security/CredentialStore.js';
import { SessionStore } from './security/SessionStore.js';
import { loadDefaultMaterialProfileRegistry, type MaterialProfileRegistry } from './materials/MaterialProfileRegistry.js';
import { loadDefaultLabProfile, mergeNamespace, type LabProfile } from './labProfile/labProfile.js';
import { AuthorizationService } from './security/AuthorizationService.js';
import { OwnershipPolicyService } from './security/OwnershipPolicyService.js';
import { StorageService } from './storage/StorageService.js';
import { LabSyncWorker, isLabSyncConfigured } from './lab-sync/LabSyncWorker.js';
import { createLabSyncHandlers } from './api/handlers/LabSyncHandlers.js';
import { createOwnershipPolicyHandlers } from './api/handlers/OwnershipPolicyHandlers.js';
import { createPermissionsHandlers } from './api/handlers/PermissionsHandlers.js';
import { createWorkspaceContextAccessHandlers } from './api/handlers/WorkspaceContextAccessHandlers.js';

/**
 * Null extractor that returns empty results with a diagnostic.
 * Used when the extractor profile is missing or disabled.
 */
function nullExtractor(reason: string): ExtractorAdapter {
  return {
    async extract() {
      return {
        candidates: [],
        diagnostics: [
          {
            severity: 'error',
            code: 'CONFIG_MISSING',
            message: reason,
          },
        ],
      };
    },
  };
}

/**
 * Default server configuration.
 */
const DEFAULT_CONFIG: Required<ServerConfig> = {
  port: 3001,
  host: '0.0.0.0',
  recordsDir: 'records',
  schemaDir: 'schema',
  cors: true,
  bodyLimit: 25 * 1024 * 1024,
  logLevel: 'info',
};

function expandHomePath(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return path;
}

function resolveConfiguredPath(basePath: string, path: string): string {
  const expanded = expandHomePath(path);
  return isAbsolute(expanded) ? expanded : resolve(basePath, expanded);
}

function isTmpPath(path: string): boolean {
  return path === '/tmp' || path.startsWith('/tmp/');
}

function resolveRepositoryMode(repoConfig: RepositoryConfig): RepositoryConfig['mode'] {
  return repoConfig.mode ?? (repoConfig.git?.url?.trim() ? 'remote-git' : 'embedded-git');
}

/**
 * Load the declarative lab identity profile, overriding its namespace with the
 * live repo config (config wins, deterministically — phase 1.4). Returns
 * undefined when the registry file is absent so callers keep back-compat.
 */
function labProfileFor(ctx: AppContext, appConfig?: AppConfig): LabProfile | undefined {
  const schemaDir = ctx.schemaDir;
  let profile: LabProfile;
  try {
    profile = loadDefaultLabProfile(schemaDir);
  } catch {
    return undefined;
  }
  const repo = appConfig ? getDefaultRepository(appConfig) : null;
  return mergeNamespace(profile, repo?.namespace ?? null);
}

/**
 * Application context holding all initialized components.
 */
export interface AppContext {
  formulaModel?: () => import('./knowledge/InquiryRead.js').InquiryModel | undefined;
  scientificWorkspace?: import('./workspace/ScientificWorkspace.js').ScientificWorkspace;
  protocolAuthoring?: {
    workbench: import('./ingestion/ProtocolSourceWorkbench.js').ProtocolSourceWorkbench
    engine: import('./ingestion/ProtocolWorkbenchDrafting.js').ProtocolWorkbenchDrafting
  }
  chatWarmChanges?:{invalidate?:()=>void};
  paperProofs?: import('./knowledge/paper/PaperProofReader.js').PaperProofReader;
  paperClaimDrafts?: PaperClaimDrafts;
  /** Required actor-private request journal; canonical publication remains admission-gated. */
  actionProvenance?: import('./provenance/ActionProvenanceService.js').ActionProvenanceService;
  /** When this process loaded its configuration — used by /api/admin/reload to tell whether a
   *  boot-only surface (lifecycles, policy bundles, registry) changed since boot. */
  bootedAt: Date;
  schemaRegistry: SchemaRegistry;
  validator: AjvValidator;
  lintEngine: LintEngine;
  repoAdapter: RepoAdapter;
  sourceReads?:SourceReadService;
  sourceRetrieval?:SourceRetrievalService;
  store: RecordStoreImpl;
  boundary: Boundary;
  reliance?: Reliance;
  indexManager: IndexManager;
  uiSpecLoader: UISpecLoader;
  workspaceRoot: string;
  dataDir: string;
  repositoryMode: RepositoryConfig['mode'];
  recordsDir: string;
  schemaDir: string;
  appConfig?: AppConfig | undefined;
  configPath?: string | undefined;
  predicateRegistry?: PredicateRegistry | undefined;
  /** QMS7-3: registry-kind lifecycle coverage (undefined when the load failed). */
  kindLifecycleRegistry?: KindLifecycleRegistry | undefined;
  identity?: ResolvedIdentity | undefined;
  localIdentityService: LocalIdentityService;
  credentialStore: CredentialStore;
  sessionStore: SessionStore;
  authorizationService: AuthorizationService;
  /** The single ownership-policy service instance (constructed in initializeApp,
   *  beside AuthorizationService's) — OWN-9 reuses it for the handlers: one
   *  instance, one truth. */
  ownershipPolicyService: OwnershipPolicyService;
  platformRegistry: PlatformRegistry;
  lifecycleEngine: LifecycleEngine;
  policyBundleService: PolicyBundleService;
  materialProfileRegistry: MaterialProfileRegistry;
  jsonLdIndex: JsonLdIndex;
  jsonLdProjector: JsonLdProjector;
  graphQueryService?: GraphQueryService;
  extractionRunner?: ExtractionRunnerService;
  /** Shared metrics instance owned by extractionRunner; read by extract handlers. */
  extractionMetrics?: ExtractionMetrics;
  storageService: StorageService;
  /**
   * Best-effort audit trail. Run-start (§17-20) and future spec-paragraph-10
   * hooks consume it. Constructed during initializeApp wiring and attached to
   * ctx there (constructed after the ctx literal, hence optional).
   */
  auditService?: AuditEventService;
}

/**
 * Build the ExtractionRunnerService for a booted AppContext. Lives in one
 * place so EVERY entry point that calls initializeApp (HTTP server, MCP
 * stdio, the corpus-intake CLI) gets the same compile edge. Profile comes
 * from config.yaml ai.extractor — missing/disabled ⇒ nullExtractor
 * (declared failure; never a fabricated runner).
 */
function buildExtractionRunner(ctx: AppContext): { runner: ExtractionRunnerService; metrics: ExtractionMetrics } {
  const extractorProfile = ctx.appConfig?.ai?.extractor;
  const extractorFactory = (_targetKind: string): ExtractorAdapter => {
    if (!extractorProfile || !extractorProfile.enabled) {
      return nullExtractor('extractor profile missing or disabled');
    }
    return new OpenAICompatibleExtractor({ config: extractorProfile });
  };
  const populator = new MentionCandidatePopulator({ store: ctx.store });
  const metrics = new ExtractionMetrics();
  const runner = new ExtractionRunnerService({
    extractorFactory,
    populator,
    pipelinePath: join(ctx.schemaDir, 'registry/compile-pipelines/extraction-compile.yaml'),
    libraryMatcher: (fileName, content) =>
      findMatchingLibraryExtractor({ fileName, contentPreview: content }),
    metrics,
  });
  return { runner, metrics };
}

/**
 * Initialize all application components.
 */
export async function initializeApp(
  basePath: string,
  config: ServerConfig = {}
): Promise<AppContext> {
  const opts = { ...DEFAULT_CONFIG, ...config };
  
  console.log(`Initializing app with base path: ${basePath}`);

  // Try to load configuration from config.yaml
  // Search: env var -> current basePath -> parent directory (server/ -> repo root) -> fallback
  function findConfigPath(base: string): string {
    if (process.env.CONFIG_PATH) return process.env.CONFIG_PATH;
    const direct = resolve(base, 'config.yaml');
    if (existsSync(direct)) return direct;
    const parent = resolve(base, '..', 'config.yaml');
    if (existsSync(parent)) return parent;
    return direct;
  }

  let appConfig: AppConfig | undefined;
  let repoConfig: RepositoryConfig | undefined;
  const configPath = findConfigPath(basePath);

  try {
    if (process.env.CONFIG_PATH && !existsSync(configPath)) throw new Error('Configured application file does not exist: ' + configPath);
    appConfig = await loadConfig({ configPath });
    repoConfig = getDefaultRepository(appConfig) ?? undefined;
    
    if (repoConfig) {
      console.log(`Loaded repository configuration: ${repoConfig.id}`);
      if (repoConfig.git?.url) {
        console.log(`  Git URL: ${repoConfig.git.url}`);
        console.log(`  Branch: ${repoConfig.git.branch}`);
        console.log(`  Auto-commit: ${repoConfig.sync?.autoCommit ?? false}`);
        console.log(`  Auto-push: ${repoConfig.sync?.autoPush ?? false}`);
      }
    }
  } catch (err) {
    // Missing files already receive defaults in loadConfig. Invalid configuration
    // must never reopen publication by falling back to enabled defaults.
    throw new Error('Refusing to start with invalid application configuration', { cause: err });
  }
  
  // Boot timestamp: /api/admin/reload uses it to decide whether a BOOT-ONLY surface
  // (lifecycles, policy bundles, registry) changed since this process started — those are not
  // re-entrant, so the reload reports them as requiring a restart instead of pretending.
  const bootedAt = new Date();

  // Initialize schema registry
  const schemaRegistry = createSchemaRegistry();
  
  // Load all schemas from schema directory
  const schemaDir = resolve(basePath, opts.schemaDir);
  console.log(`Loading schemas from: ${schemaDir}`);
  
  const loadResult = await loadAllSchemas({
    basePath: schemaDir,
    recursive: true,
  });
  
  if (loadResult.errors.length > 0) {
    console.warn(`Schema loading warnings:`);
    for (const err of loadResult.errors) {
      console.warn(`  - ${err.path}: ${err.error}`);
    }
  }
  
  console.log(`Loaded ${loadResult.entries.length} schemas`);
  
  // Add schemas to registry
  schemaRegistry.addSchemas(loadResult.entries);
  
  // Initialize validator and add schemas
  const validator = createValidator();
  
  // Get topological order for adding schemas (dependencies first)
  const orderedIds = schemaRegistry.getTopologicalOrder();
  for (const id of orderedIds) {
    const entry = schemaRegistry.getById(id);
    if (entry) {
      validator.addSchema(entry.schema, entry.id);
    }
  }
  
  console.log(`Added ${orderedIds.length} schemas to validator`);
  
  // Initialize lint engine
  const lintEngine = createLintEngine();

  // Load predicate registry
  let predicateRegistry: PredicateRegistry | undefined;
  const registryPath = resolve(schemaDir, 'registry/predicates.registry.yaml');
  try {
    predicateRegistry = loadPredicateRegistry(registryPath);
    console.log(`Loaded ${predicateRegistry.size} predicates from registry`);
  } catch (err) {
    console.warn('Failed to load predicate registry:', err instanceof Error ? err.message : err);
  }

  // Load lint specs (*.lint.yaml files from schema directory)
  const lintLoadResult = await loadAllLintSpecs({ basePath: schemaDir, recursive: true });

  if (lintLoadResult.errors.length > 0) {
    console.warn('Lint spec loading warnings:');
    for (const err of lintLoadResult.errors) {
      console.warn(`  - ${err.path}: ${err.error}`);
    }
  }

  // Inject predicate registry IDs into the approved-predicate rule before adding to engine
  let lintSpecCount = 0;
  let lintRuleCount = 0;
  for (const { name, spec } of lintLoadResult.specs) {
    // A spec with no rules may still declare an actor-side `authoring:`
    // policy — it must reach the engine either way.
    if (spec.rules.length === 0 && spec.authoring === undefined) continue;

    // Inject registry values into the approved-predicate rule
    if (predicateRegistry) {
      for (const rule of spec.rules) {
        if (rule.id === 'approved-predicate' && rule.assert.op === 'in') {
          (rule.assert as { values: string[] }).values = predicateRegistry.getAllIds();
        }
      }
    }

    lintEngine.addSpec(name, spec);
    lintSpecCount++;
    lintRuleCount += spec.rules.length;
  }

  console.log(`Loaded ${lintSpecCount} lint specs, ${lintRuleCount} rules`);
  
  // Initialize lifecycle engine and load lifecycle specs
  const lifecycleEngine = new LifecycleEngine()
  const lifecycleDir = resolve(schemaDir, 'core/lifecycles')
  const loadedCount = loadLifecyclesFromDir(lifecycleDir, lifecycleEngine)
  console.log(`Loaded ${loadedCount} lifecycle specs`)

  // Load registry-kind lifecycle coverage (QMS7-3). Same try/catch + loud
  // console pattern as the predicate registry above: the LOADER throws on
  // malformed coverage (unknown lifecycle, bad defaultState, unknown/duplicate
  // kind), a bad deploy degrades loudly to the no-stamp behavior.
  let kindLifecycleRegistry: KindLifecycleRegistry | undefined;
  const coveragePath = resolve(schemaDir, 'registry/registry-kinds.registry.yaml');
  try {
    kindLifecycleRegistry = loadKindLifecycleRegistry(coveragePath, {
      lifecycle: lifecycleEngine,
      knownKinds: collectKnownKinds(schemaRegistry.getAll()),
    });
    console.log(`Loaded ${kindLifecycleRegistry.size} registry-kind lifecycle coverage entries (${kindLifecycleRegistry.lifecycle})`);
  } catch (err) {
    console.warn('Failed to load registry-kind lifecycle coverage:', err instanceof Error ? err.message : err);
  }

  // Initialize policy bundle service and load bundles
  const policyBundleService = new PolicyBundleService()
  const bundleDir = resolve(schemaDir, 'core/policy-bundles')
  const bundleCount = policyBundleService.loadFromDir(bundleDir)
  console.log(`Loaded ${bundleCount} policy bundles`)

  const materialProfileRegistry = loadDefaultMaterialProfileRegistry(schemaDir)
  console.log(`Loaded ${materialProfileRegistry.list().length} material authoring profiles`)

  if (!repoConfig) {
    repoConfig = createEmbeddedDefaultRepositoryConfig(opts.recordsDir);
    appConfig = {
      ...(appConfig ?? DEFAULT_APP_CONFIG),
      repositories: [repoConfig],
    };
    console.log(`No repository configured; using durable embedded Git repository: ${repoConfig.id}`);
  }

  const dataDir = resolveConfiguredPath(basePath, appConfig?.server?.dataDir ?? '~/.computable-lab');
  const workspaceDir = resolveConfiguredPath(basePath, appConfig?.server?.workspaceDir ?? join(dataDir, 'workspaces'));
  const repoMode = resolveRepositoryMode(repoConfig);
  const workspacePath = repoMode === 'remote-git' ? join(workspaceDir, repoConfig.id) : basePath;

  console.log(`Repository storage mode: ${repoMode}`);
  console.log(`  Data dir: ${dataDir}`);
  if (repoMode === 'remote-git') console.log(`  Workspace dir: ${workspacePath}`);
  if (isTmpPath(dataDir) || (repoMode === 'remote-git' && isTmpPath(workspacePath))) {
    console.warn('Storage is configured under /tmp; records may disappear after restart. Set server.dataDir to a durable path.');
  }

  const repoAdapter = await createRepoAdapter({
    repoConfig,
    workspacePath,
    dataDir,
    publicationMode: appConfig?.transactions?.publicationMode ?? 'enabled',
  });
  const workspaceRoot =
    (repoAdapter as { worktreePath?: string }).worktreePath ??
    (repoMode === 'remote-git' ? workspacePath : basePath);
  
  // Resolve GitHub identity from PAT (if configured)
  let identity: ResolvedIdentity | undefined;
  if (repoConfig?.git?.auth?.type === 'token' && repoConfig.git.auth.token) {
    identity = await resolveGitHubIdentity(repoConfig.git.auth.token);
    console.log(`Resolved identity: ${identity.username}`);
  }

  // Get records directory from config or use default
  const recordsDir = repoConfig?.records?.directory || opts.recordsDir;

  // Initialize record store (use resolved identity for git commits)
  const seedDir = resolveSeedRecordsDir();
  const catalogDefaults = planningDefinitions();
  const store = new RecordStoreImpl(repoAdapter, validator, lintEngine, {
    baseDir: recordsDir,
    author: identity?.username ?? 'record-store',
    email: identity?.email ?? 'store@computable-lab.com',
    cascadePolicyPath: join(schemaDir, 'store/reference-cascade.yaml'),
    ...(seedDir ? { seedDir } : {}),
    catalogDefaults,
    // Same list the record API walls read below: the store backstop and the
    // API answer 405/APPEND_ONLY from one data source (W2-5 §3.2).
    appendOnlyKinds: appConfig?.server?.appendOnlyKinds ?? DEFAULT_APP_CONFIG.server?.appendOnlyKinds ?? [],
    // L1-RECORD-LOCK-GUARD-1 (AM-10): the store's content-lock policy is
    // engine-backed — the server's OWN loaded LifecycleEngine (the same
    // instance the lifecycle API and handler echoes read), never a
    // second hardcoded set. Absent config falls back to the shared
    // defaultContentLockedStates (declared YAML); here production injects
    // the real engine.
    contentLockedStates: (id) => lifecycleEngine.contentLockedStates(id),
  });

  // Home/registry/standalone runs use this real parent study. Materialize its
  // declared seed before indexing and source revision capture, without changing
  // any existing study, run or workspace state.
  if (seedDir) {
    try {
      const scratch = await ensureScratchStudy(store, seedDir);
      if (scratch === 'created') console.log('Initialized the shared scratch workspace study');
    } catch (err) {
      console.warn('Scratch workspace initialization failed:', err);
    }
  }

  // Local credential/session stores live under server.dataDir/auth (non-git):
  // identity records sync; the secret verifier does not.
  const authDir = join(dataDir, 'auth');
  const credentialStore = new CredentialStore(authDir);
  const sessionStore = new SessionStore(authDir);
  const localIdentityService = new LocalIdentityService(store, sessionStore, (userId) => credentialStore.hasCredential(userId));

  const ownershipPolicyService = new OwnershipPolicyService(store);
  const authorizationService = new AuthorizationService(store, ownershipPolicyService,
    new PolicyBook(join(dataDir, 'governance', encodeURIComponent(repoConfig.id) + '.policies')));
  const root = process.env.CL_QMS_HOME;
  if (root) {
    const workspace = realpathSync(workspaceRoot);
    const privateDir = realpathSync(root);
    if (!isAbsolute(root) || privateDir === workspace || privateDir.startsWith(workspace + '/')) {
      throw new Error('CL_QMS_HOME must be an absolute private directory outside the workspace');
    }
  } else {
    console.warn('Signed document publication disabled. Configure CL_QMS_HOME before using controlled documents.');
  }
  const boundary = new Boundary(root ? new Ledger(root,repoConfig.id) : undefined, {
    repo: repoAdapter, store, auth: authorizationService, sessions: sessionStore, engine: lifecycleEngine,
    reauthenticate: async (id,password) => {
      const verifier = await credentialStore.getVerifier(id);
      return !!verifier && verifyPassword(password,verifier);
    },
    schemaFile: join(schemaDir,'lab','controlled-document.schema.yaml'),
    policy: () => policyBundleService.getBundle(ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_APP_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX'),
  });
  store.setBoundary(boundary);
  if (repoAdapter.publicationMode?.() !== 'read-only') await localIdentityService.ensureLocalAdminUser();
  // Initialize index manager
  const indexManager = createIndexManager(repoAdapter, {
    catalogDefaults,
    baseDir: recordsDir,
    cachePath:resolve(workspaceRoot,'var','record-metadata.sqlite'),
  });
  
  // Load UI specs (*.ui.yaml files from schema directory)
  const uiSpecLoader = createUISpecLoader();
  const uiLoadResult = await loadAllUISpecs(uiSpecLoader, schemaDir);
  if (uiLoadResult.errors.length > 0) {
    console.warn('UI spec loading warnings:');
    for (const err of uiLoadResult.errors) {
      console.warn(`  - ${err.path}: ${err.error}`);
    }
  }
  console.log(`Loaded ${uiLoadResult.loaded} UI specs`);

  const { registry: platformRegistry, source: platformRegistrySource } = await loadPlatformRegistry(basePath);
  console.log(`Loaded ${platformRegistry.listPlatforms().length} platform manifests from ${platformRegistrySource}`);

  // Build initial index
  try {
    if(!await indexManager.load())await indexManager.rebuild();
    console.log(`Index built with ${indexManager.size()} records`);
  } catch (err) {
    console.warn('Failed to build initial index:', err);
  }

  // JSON-LD index — Phase 1 substrate for /browser advanced search and the
  // shared slash menu. Opened after UI specs load so the projector can read
  // facet paths from `*.ui.yaml`. The store's writeHook then keeps the index
  // in sync as records change.
  const jsonLdIndexPath =
    process.env.JSONLD_INDEX_PATH ||
    resolve(workspaceRoot, 'var', 'jsonld-index.sqlite');
  const jsonLdIndex = new JsonLdIndex({ dbPath: jsonLdIndexPath });
  const jsonLdProjector = new JsonLdProjector({
    getUiSpec: (id) => uiSpecLoader.get(id),
  });
  let graphProjection:GraphProjectionService|undefined;
  let sourceRetrieval:SourceRetrievalService|undefined;
  const chatWarmChanges:{invalidate?:()=>void}={};
  const notifyChatChanges=(records:readonly {payload:unknown}[],deletes:readonly string[])=>{
    if(deletes.length||records.some(record=>(record.payload as {kind?:string})?.kind!=='audit-event'))chatWarmChanges.invalidate?.();
  };
  store.setWriteHook({
    onCommit: notification=>jsonLdIndex.applyRecordTransaction(notification,record=>jsonLdProjector.project(record),async batch=>{notifyChatChanges(batch.upserts,batch.deletes);indexManager.applyCommittedBatch(batch);sourceRetrieval?.enqueueBatch(batch);await graphProjection?.applyBatch(batch);}),
    onUpsert: async(env) => {notifyChatChanges([env],[]);jsonLdIndex.upsert(jsonLdProjector.project(env));indexManager.applySourceChanges([env],[]);sourceRetrieval?.enqueue([env.recordId]);await graphProjection?.applyChanges([env],[]);},
    onDelete: async(id) => {notifyChatChanges([],[id]);jsonLdIndex.tombstone(id);indexManager.applySourceChanges([],[id]);sourceRetrieval?.enqueue([id]);await graphProjection?.applyChanges([],[id]);},
  });

  await jsonLdIndex.reconcileKind('controlled-document', async id => !!await store.get(id));
  // Bootstrap only headers from the existing metadata projection. Heavy source
  // bodies are indexed by bounded adapters, never by an all-record startup read.
  if(jsonLdIndex.size()===0){
    const entries=await indexManager.query({});
    for(const entry of entries)jsonLdIndex.upsert(jsonLdProjector.project({recordId:entry.recordId,schemaId:entry.schemaId,payload:{kind:entry.kind,title:entry.title,links:entry.links}}));
  }

  if(repoAdapter.transactionCapabilities?.().atomicPublication){
    try{await store.replayPendingIndexes();}catch(error){console.warn('Committed record index replay is pending:',error);}
  }

  // Backfill owner policies for pre-existing policy-root records that have no
  // ACL (otherwise "no policy = open to everyone" leaks them to other users).
  // Idempotent; a no-op once everything is stamped.
  try {
    const backfilled = await authorizationService.backfillOwnerPolicies(LOCAL_ADMIN_USER_ID,indexManager);
    if (backfilled > 0) {
      console.log(`Backfilled ${backfilled} owner access ${backfilled === 1 ? 'policy' : 'policies'} for pre-existing records`);
    }
  } catch (err) {
    console.warn('Owner-policy backfill failed (records may remain open):', err);
  }

  // Graph Search Engine — one read-oriented query layer over the lab graph,
  // sharing a single engine between the Find UI and the lab.* MCP tools (§1.1).
  // Built here (not in createServer) so the MCP stdio entry point (which only
  // calls initializeApp) also gets the service.
  const sourceReads=new SourceReadService(store,indexManager,authorizationService.book);
  const graphScopeCtx = {
    store,indexManager,workspaceRoot,localIdentityService,sourceReads,repoAdapter,validator,
    jsonLdIndex,
    appConfig,
  };
  const graphQueryService = await createGraphQueryService(graphScopeCtx);
  graphProjection=graphQueryService.projection;
  sourceRetrieval=createSourceRetrievalService({store,repoAdapter,indexManager,validator,sourceReads,graphQueryService,appConfig},resolve(workspaceRoot,'var','source-passages.sqlite'));
  sourceRetrieval.start();
  graphQueryService.rebuild = graphQueryService.rebuild.bind(graphQueryService);

  // Phase A1 — inclusive biology identity spine (organisms, strains, conditions).
  // Idempotent; re-running reuses existing terms. Non-fatal: a seed failure must
  // not prevent the app from serving.
  try {
    const seeded = await seedBiologicalTerms(store, schemaDir);
    console.log(
      `Seeded biology terms: ${seeded.terms} species/cell-lines, ${seeded.strains} strains, ${seeded.conditions} conditions`,
    );
    // Committed source hooks update metadata and graph projections incrementally.
  } catch (err) {
    console.warn('Biology term seeding failed (non-fatal):', err);
  }

  // Phase F — materialize the reused universal protocols (e.g. Biological Material
  // Transfer) into the lab store so they are SELECTABLE in the Protocol tab (the
  // plural records/seed/protocols dir is not auto-merged). Idempotent.
  try {
    // Seed fixtures live relative to the CODEBASE records/seed, not the data
    // worktree (workspaceRoot). resolveSeedRecordsDir() walks up to find it.
    const seedDir = resolveSeedRecordsDir();
    const seedProtocolsDir = resolve(seedDir ?? '', 'protocols');
    const proto = await ensureSeedProtocols(store, seedProtocolsDir);
    if (proto.created.length > 0 || proto.reused.length > 0) {
      console.log(`Seed protocols: created [${proto.created.join(', ')}], reused [${proto.reused.join(', ')}]`);
    }
  } catch (err) {
    console.warn('Seed protocol materialization failed (non-fatal):', err);
  }

  console.log(`App initialized`);

  const ctx: AppContext = {
    chatWarmChanges,
    bootedAt,
    boundary,
    schemaRegistry,
    validator,
    lintEngine,
    repoAdapter,
    store,
    indexManager,
    uiSpecLoader,
    workspaceRoot,
    dataDir,
    repositoryMode: repoMode,
    recordsDir,
    schemaDir,
    appConfig,
    configPath,
    predicateRegistry,
    ...(kindLifecycleRegistry !== undefined ? { kindLifecycleRegistry } : {}),
    identity,
    localIdentityService,
    credentialStore,
    sessionStore,
    authorizationService,
    ownershipPolicyService,
    platformRegistry,
    lifecycleEngine,
    policyBundleService,
    materialProfileRegistry,
    jsonLdIndex,
    jsonLdProjector,
    sourceReads,
    sourceRetrieval,
    ...(graphQueryService ? { graphQueryService } : {}),
    storageService: new StorageService(appConfig?.storageDevices ?? []),
  };
  // Shared by HTTP and initializeApp-only consumers (including external MCP).
  // Construction does not import history, publish a record or start journal recovery.
  const provenanceRoot=process.env.AI_THREADS_ROOT||resolve(workspaceRoot,'var','ai-threads');
  ctx.actionProvenance=new ActionProvenanceService(ctx,provenanceRoot);
  graphQueryService.attachSources({repoAdapter,validator,...(sourceRetrieval?{sourceRetrieval}:{}),actionProvenance:ctx.actionProvenance});
  sourceRetrieval.configuration=()=>ctx.appConfig;
  new HistoricalRecovery(ctx,provenanceRoot);

  const libraryUse = new Reliance(ctx, new UseJournal(join(dataDir,'governance','library'), repoConfig.id, root));
  ctx.reliance = libraryUse;
  store.setUseGuard((record, prior) => checkWrite(libraryUse, record, prior));

  // The compile edge lives here, not in createServer, so that EVERY
  // initializeApp consumer (HTTP, MCP stdio, corpus-intake CLI) gets it.
  const { runner: extractionRunner, metrics: extractionMetrics } = buildExtractionRunner(ctx);
  ctx.extractionRunner = extractionRunner;
  ctx.extractionMetrics = extractionMetrics;

  if (repoAdapter.transactionCapabilities?.().atomicPublication) setImmediate(() => {
    void import('./drafts/FormDraftService.js')
      .then(module => module.replayAcceptedDraftSettlements(ctx))
      .then(result => { if (result.pending) console.warn('Accepted draft settlements pending:',result.pending); })
      .catch(error => console.warn('Accepted draft recovery pending:',error));
  });
  return ctx;
}

/**
 * Create and configure a Fastify server.
 */
export async function createServer(
  ctx: AppContext,
  config: ServerConfig = {}
): Promise<ReturnType<typeof Fastify>> {
  const opts = { ...DEFAULT_CONFIG, ...config };

  // Process boot time for /api/admin/reload: boot-only surfaces (lifecycles, policy bundles,
  // registry) are loaded once in initializeApp and are not re-entrant, so the reload compares their
  // file mtimes against this and reports them as requiring a restart instead of pretending.
  const bootedAt = ctx.bootedAt ?? new Date();
  
  // Create Fastify instance
  const fastify = Fastify({
    logger: {
      level: opts.logLevel,
    },
    bodyLimit: opts.bodyLimit,
    // find-my-way defaults to maxParamLength 100 and answers with a bare
    // router 404 for any :param match longer than that — the handler never
    // runs. Corpus-intake record ids are legitimately longer: the handbook
    // section-split mints tree ids like
    // PDT-vendor-protocol-dneasy-blood-pdf__purification-of-total-dna-... (109
    // chars) and derived EVG ids exceed 120. Long ids must reach the handlers
    // so their real 404/400 envelopes surface, not "Route ... not found".
    maxParamLength: 512, // long intake ids must reach handlers, not router 404s
  });
  
  fastify.addHook('onRequest', (request,_reply,done) => requestScope.run(request,done));
  fastify.addHook('onClose', async () => {ctx.reliance?.journal.close()});
  installReadActorHook(fastify,ctx.localIdentityService);

  // Register CORS if enabled
  if (opts.cors) {
    await fastify.register(cors, {
      origin: true,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    });
  }

  // Register multipart support for file uploads
  await fastify.register(multipart, {
    limits: {
      fileSize: 25 * 1024 * 1024, // 25 MB — match JSON bodyLimit
      files: 5,
    },
  });

  // Create handlers
  // Lazily-bound warm requester: the prompt warmer, orchestrator, and run
  // context assembler are all created later (AI runtime init), but record
  // handlers need a stable callback reference now.
  let requestRunWarm: ((runId: string) => void) | undefined;

  const roleResolver = new RoleResolver(ctx.store);
  const auditService = new AuditEventService(ctx.store);
  // Expose on ctx so route handlers (run-start gate) can append audit events.
  ctx.auditService = auditService;
  // Lifecycle-bypass self-report (spec §10 gap): lazily wire the store's
  // detector now that lifecycleEngine + auditService exist (same late-binding
  // pattern as requestRunWarm / setWriteHook). Direct store.update writers
  // that flip a managed record's state without the API gate get audited.
  ctx.store.setLifecycleBypassAudit({ engine: ctx.lifecycleEngine, audit: auditService });
  let inquiryModel: import('./knowledge/InquiryRead.js').InquiryModel | undefined;
  ctx.formulaModel = () => inquiryModel;
  const recordHandlers = createRecordHandlers(
    ctx.store,
    ctx.indexManager,
    ctx.identity,
    () => ctx.appConfig?.lab?.materialTracking,
    ctx.lifecycleEngine,
    (runId) => requestRunWarm?.(runId),
    {
      platformRegistry: ctx.platformRegistry,
      identityService: ctx.localIdentityService,
      sourceReads:ctx.sourceReads,
      actionProvenance:()=>ctx.actionProvenance,
      authorizationService: ctx.authorizationService,
      verifyDocumentSession: async (request, id) => {
        const token = request.headers['x-cl-session'];
        return typeof token === 'string' && await ctx.sessionStore.resolve(token) === id;
      },
      ownershipPolicyService: ctx.ownershipPolicyService,
      inquiryModel: () => inquiryModel,
      roleResolver,
      auditService,
      // Declarative authoring gates (*.lint.yaml `authoring:` blocks).
      getAuthoringPolicy: (schemaId) => ctx.lintEngine.authoringPolicyForSchema(schemaId),
      // Live accessor: ctx.appConfig is reassigned at runtime (PATCH /api/config),
      // so resolve the bundle id per call, same pattern as materialTracking.
      getPolicySettings: () => ctx.policyBundleService.resolveSettings(
        ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_APP_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX'
      ),
      getAppendOnlyKinds: () => ctx.appConfig?.server?.appendOnlyKinds ?? DEFAULT_APP_CONFIG.server?.appendOnlyKinds ?? [],
      // Live accessor, same pattern: revision+audit on ordinary review edits
      // for kinds listed in the revisionOnEditKinds data knob (W2-5 OQ1).
      getRevisionOnEditKinds: () => ctx.appConfig?.server?.revisionOnEditKinds ?? DEFAULT_APP_CONFIG.server?.revisionOnEditKinds ?? [],
      getRevisionAfterEditKinds: () => ctx.appConfig?.server?.revisionAfterEditKinds ?? DEFAULT_APP_CONFIG.server?.revisionAfterEditKinds ?? [],
      // QMS7-3: registry-kind lifecycle coverage (loaded in initializeApp;
      // absent when the load failed → no stamp-at-create, degraded loudly).
      getKindLifecycleCoverage: () => ctx.kindLifecycleRegistry,
      // f3server: schema-driven provenance check — consult the schema registry
      // to decide which provenance fields to inject. Absent → kind-based fallback.
      getSchemaProperties: makeGetSchemaProperties(ctx.schemaRegistry),
    },
  );
  const schemaHandlers = createSchemaHandlers(ctx.schemaRegistry);
  const validationHandlers = createValidationHandlers(ctx.validator, ctx.lintEngine);
  const gitHandlers = createGitHandlers(ctx.repoAdapter);
  const treeHandlers = createTreeHandlers(ctx.indexManager, ctx.store, ctx.platformRegistry);
  const libraryHandlers = createLibraryHandlers(ctx.store);
  const ontologyHandlers = createOntologyHandlers();
  // Pass the live config accessor so the spine's tier-4 Exa vendor provider
  // reads a freshly-pasted key (PATCH /api/config) without a server restart,
  // same as the vendor search + equipment handlers.
  const resolveSpine = createResolveSpineFromContext({ ...ctx, getAppConfig: () => ctx.appConfig });
  const resolveHandlers = createResolveHandlers(resolveSpine);

  // Warm the remote ontology (OLS4) connection at boot. The first request to
  // EBI pays a cold DNS+TLS handshake that can exceed the spine's remote
  // timeout (2.5s) — when it does, that tier is aborted and the first user
  // search returns no ontology hits (the "type 'liver' → nothing, but 'liver '
  // → matches" report: the trailing space just bought time for the connection
  // to warm). Paying the handshake here, before anyone types, means the user's
  // first real search hits a warm connection and resolves normally.
  // Fire-and-forget and fully best-effort: on an offline appliance this simply
  // times out in the background and is ignored.
  void resolveSpine
    .resolve('cell', { limit: 1 })
    .catch(() => {});

  // Warm the local OBO snapshots for the same reason: today they are parsed
  // lazily inside the first search, and a missing/unparsable file only shows up
  // as a quietly smaller result set. Deferred via setImmediate so parsing never
  // blocks boot, and best-effort so an unreadable registry cannot fail startup.
  // A healthy boot logs nothing; each broken source gets ONE named warn line.
  setImmediate(() => {
    try {
      for (const status of warmLocalOboSources()) {
        if (!status.ok) {
          console.warn(
            `local-obo source ${status.id} failed to load from ${status.path}: ${status.error}`,
          );
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`local-obo sources failed to load: ${message}`);
    }
  });

  // Compile hot path uses the SHARED full resolve() spine (local records + OAK +
  // OLS4), so the compiler agrees with the UI and agent — "one resolution path,
  // one answer." Local tiers (records, OAK) resolve fast/on-box; the remote OLS4
  // tier is best-effort under the spine's own timeout and omits when offline.
  // When no OAK service is configured the spine still serves local records and
  // OLS4; the resolver is always wired (unlike the old OAK-gated construction).
  const compileOntologyResolver = createCompileOntologyResolver(
    resolveSpine,
    { localOnly: false },
  );
  const vendorSearchHandlers = createVendorSearchHandlers({
    // Live accessor, not a snapshot: PATCH /api/config (onConfigUpdate above)
    // reassigns ctx.appConfig, so reading it per-request lets a freshly-pasted
    // Exa key take effect without a server restart.
    getAppConfig: () => ctx.appConfig,
    workspaceRoot: ctx.workspaceRoot,
    // Phase 9: GraphLemur ingest persists each PDF as a study-scoped
    // artifact record when the request supplies a studyId, so the
    // workspace Browse tab can surface it durably.
    store: ctx.store,
  });
  const vendorExaHandlers = createVendorExaHandlers({
    // Live accessor (same rationale as vendorSearchHandlers): a key pasted
    // into Settings takes effect immediately, no server restart.
    getAppConfig: () => ctx.appConfig,
    store: ctx.store,
  });
  const vendorDocumentHandlers = createVendorDocumentHandlers(ctx.store);
  const chemistryHandlers = createChemistryHandlers();
  const tagHandlers = createTagHandlers(ctx.store);
  const materialPrepHandlers = createMaterialPrepHandlers(ctx.store, ctx.indexManager);
  const materialLifecycleHandlers = createMaterialLifecycleHandlers(ctx.store, ctx.indexManager, ctx.lifecycleEngine, {
    identityService: ctx.localIdentityService,
    roleResolver,
    getPolicySettings: () => ctx.policyBundleService.resolveSettings(
      ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_APP_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX'
    ),
  });
  const materialProfileHandlers = createMaterialProfileHandlers(ctx.materialProfileRegistry, ctx.store);
  const inventoryShelfHandlers = createInventoryShelfHandlers(ctx.store);
  const extractProtocolHandlers = createExtractProtocolHandlers(ctx.workspaceRoot);
  const aiProfile = ctx.appConfig?.ai ? resolveAiProfile(ctx.appConfig.ai) : undefined;
  const assuranceThreshold = ctx.appConfig?.ai?.assuranceThreshold;
  // Mutable ref so the orchestrator can be wired after lazy AI init completes.
  const pbOrchestratorRef = { current: undefined as import('./ai/types.js').AgentOrchestrator | undefined };
  const protocolBuilderHandlers = createProtocolBuilderHandlers(
    ctx.workspaceRoot,
    aiProfile?.inference ? {
      baseUrl: aiProfile.inference.baseUrl,
      model: aiProfile.inference.model,
      ...(aiProfile.inference.apiKey ? { apiKey: aiProfile.inference.apiKey } : {}),
      ...(aiProfile.inference.temperature ? { temperature: aiProfile.inference.temperature } : {}),
      // VPDF-4 (D2-1): the settings-declared token budget rides the chunk
      // call — the hardcoded 8192 is gone; the budget is DATA.
      ...(aiProfile.inference.maxTokens !== undefined ? { maxTokens: aiProfile.inference.maxTokens } : {}),
      // Thinking presets are config (data): what a level means is the serving
      // stack's business (chat_template_kwargs vs reasoning_effort).
      ...(aiProfile.inference.thinkingLevels ? { thinkingLevels: aiProfile.inference.thinkingLevels } : {}),
      ...(aiProfile.inference.defaultThinkingLevel ? { defaultThinkingLevel: aiProfile.inference.defaultThinkingLevel } : {}),
    } : undefined,
    pbOrchestratorRef,
    // VPDF-3 (D1): the review route's stream persists its candidate through
    // the same store the record API walls read.
    ctx.store,
  );
  const semanticsHandlers = createSemanticsHandlers(ctx);
  const runWorkspaceHandlers = createRunWorkspaceHandlers(ctx);
  // GC-12 (deliverable D): the GC run-sheet attach + Analyze glue (thin
  // wrapper over the GC-4 shipped registration service).
  const runSheetHandlers = createRunSheetHandlers(ctx);
  const checkinHandlers = createCheckinHandlers({
    ctx,
    ...(aiProfile?.inference ? {
      inferenceConfig: {
        baseUrl: aiProfile.inference.baseUrl,
        model: aiProfile.inference.model,
        ...(aiProfile.inference.apiKey ? { apiKey: aiProfile.inference.apiKey } : {}),
        ...(aiProfile.inference.temperature ? { temperature: aiProfile.inference.temperature } : {}),
      },
    } : {}),
  });
  const runContextAssembler = new RunContextAssembler(ctx.store);
  const platformHandlers = createPlatformHandlers(ctx.platformRegistry);
  const labSettingsHandlers = createLabSettingsHandlers({
    // Live accessor, not a snapshot (the vendorSearchHandlers pattern below):
    // onConfigUpdate reassigns ctx.appConfig, so GET/PATCH /settings/lab read
    // the CURRENT config per request — a bundle switch is visible immediately,
    // no restart (the snapshot trap the old by-value wiring created).
    getAppConfig: () => ctx.appConfig,
    bundleService: ctx.policyBundleService,
    // Persistence reuses the PATCH /api/config writer (merge + validate +
    // atomic tmp+rename + in-memory reassign + onConfigUpdate). Lazy
    // reference: configHandlers is constructed later in this scope; the call
    // happens per-request. One writer instance = one in-memory truth.
    patchConfig: (request, reply) =>
      configHandlers.patchConfig(request as Parameters<typeof configHandlers.patchConfig>[0], reply),
    // Authz gate (QMS-8 spec DECISION): resolve the request user the way the
    // lifecycle handlers do; require the admin role via the same RoleResolver
    // the lifecycle transitions use. Explicit identity prevents a missing or
    // failed credential from becoming the local-user fallback.
    resolveRequestUser: async (request) => ctx.localIdentityService?.resolveRequestUser(request, { requireExplicitIdentity: true }) ?? null,
    roleResolver,
    auditService,
  });
  // OWN-9: the ownership-policy document API. REUSES the single
  // ownershipPolicyService instance constructed in initializeApp (beside
  // AuthorizationService's) — one instance, one truth; no second construction.
  const ownershipPolicyHandlers = createOwnershipPolicyHandlers({
    store: ctx.store,
    service: ctx.ownershipPolicyService,
    identityService: ctx.localIdentityService,
    authorizationService: ctx.authorizationService,
  });
  const lifecycleHandlers = createLifecycleHandlers({
    engine: ctx.lifecycleEngine,
    store: ctx.store,
    roleResolver,
    resolveRequestUser: async (request) => ctx.localIdentityService?.resolveRequestUser(request) ?? null,
  });
  // QMS8-A: read-only permissions & roles aggregate for the Settings section.
  // Grants use the same store read path RoleResolver uses; coverage/bundle are
  // LIVE accessor echoes (coverage may be undefined when its load failed).
  const permissionsHandlers = createPermissionsHandlers({
    store: ctx.store,
    engine: ctx.lifecycleEngine,
    getKindLifecycleRegistry: () => ctx.kindLifecycleRegistry,
    getAppConfig: () => ctx.appConfig,
    bundleService: ctx.policyBundleService,
    resolveRequestUser: async (request) => ctx.localIdentityService?.resolveRequestUser(request) ?? null,
  });
  // Workspace-context Access panel: narrow self-only, target-scoped capability
  // read — every capability is a real AuthorizationService.canAccess decision
  // for the resolved viewer (never the org aggregate).
  const workspaceContextAccessHandlers = createWorkspaceContextAccessHandlers({
    store: ctx.store,
    identityService: ctx.localIdentityService,
    authorizationService: ctx.authorizationService,
  });
  const signatureHandlers = createSignatureHandlers({
    store: ctx.store,
    credentialStore: ctx.credentialStore,
    identityService: ctx.localIdentityService,
    authorizationService: ctx.authorizationService,
    auditService,
    // Plan 4 (M1.1): live bundle accessor — POL-REGULATED denies header-only
    // identity on signature minting (same live pattern as RecordHandlers).
    getPolicySettings: () => ctx.policyBundleService.resolveSettings(
      ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_APP_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX'
    ),
  });
  const uiHandlers = createUIHandlers(ctx.uiSpecLoader, ctx.store, ctx.schemaRegistry, ctx.localIdentityService);

  // AI thread store: per-(user, endpoint) live conversations. Lives outside
  // the records git tree so chat-rate writes do not pollute commit history;
  // becomes a record on promote. Root path follows the workspace by default;
  // override via AI_THREADS_ROOT for tests / shared deployments.
  const aiThreadsRoot =
    process.env.AI_THREADS_ROOT || resolve(ctx.workspaceRoot, 'var', 'ai-threads');
  ctx.actionProvenance ??= new ActionProvenanceService(ctx,aiThreadsRoot);
  if(ctx.sourceRetrieval){ctx.sourceRetrieval.configuration=()=>ctx.appConfig;new HistoricalRecovery(ctx,aiThreadsRoot);}
  const stopActionRecovery=ctx.actionProvenance.startRecovery();
  fastify.addHook('onClose',stopActionRecovery);
  const aiThreadStore = new AiThreadStore({ rootDir: aiThreadsRoot });
  const aiThreadHandlers = createAiThreadHandlers(aiThreadStore, ctx.store, ctx.localIdentityService,
    async (actor, scope) => !!await conversationProjectSource(ctx,actor,scope));
  // L2-JOURNEY-CHECKPOINT-1: the pending-intent checkpoint store root is the SAME
  // ai-threads root (the store derives its per-(user, endpoint, scope, thread) file
  // path from it); the HTTP handlers re-implement nothing — every write delegates
  // to the store (one Ajv seam, compare-and-set resume, injection-mode refusal).
  // L2-JOURNEY-FALSIFY-1 (u1refdrill): the SAME record store (created in initializeApp and
  // carried here as ctx.store; NOT a second instance) is wired as the origin-record authority —
  // a resume consults restoreCheckpoint against it BEFORE any 'resumed' write, so a journey
  // whose origin record changed while away is blocked (409), not silently redirected.
  const pendingIntentHandlers = createPendingIntentHandlers({ rootDir: aiThreadsRoot, recordStore: ctx.store });

  const jsonLdSearchHandlers = createJsonLdSearchHandlers(
    ctx.jsonLdIndex,
    ctx.jsonLdProjector,
    ctx.store,
    {reads:ctx.sourceReads??new SourceReadService(ctx.store,ctx.indexManager),identity:ctx.localIdentityService},
  );

  // Graph Search Engine — the service is built in initializeApp (so the MCP
  // stdio entry point, which only calls initializeApp, also gets it). Here we
  // just bind the HTTP handlers to it.
  const graphQueryService = ctx.graphQueryService ?? await createGraphQueryService(ctx);
  const graphSearchHandlers = createGraphSearchHandlers(graphQueryService);
  ctx.graphQueryService = graphQueryService;
  fastify.addHook('onClose',async()=>{await ctx.sourceRetrieval?.close();await graphQueryService.close();ctx.indexManager.close();});

  // Extraction infrastructure (runner + metrics) is built in initializeApp
  // so the compile edge exists for every boot path; here we only bind the
  // HTTP handlers to it.
  const runner = ctx.extractionRunner!;
  // W2-6 semantic pass wiring (P2/P3): the ONE resolution seam
  // (resolveSemanticPassInference — optional ai.semanticPass block over the
  // active profile) + createInferenceClient, mirroring the existing
  // resolveAiProfile call-site pattern. Zero model/host literals here.
  // W2-9 (F-W29-5): the availability gate stays boot-time (no endpoint at
  // boot = SEMANTIC_PASS_UNAVAILABLE until restart, byte-unchanged behavior),
  // but the inference is resolved LIVE per-request — the vendorSearchHandlers
  // precedent (server.ts:767): PATCH /api/config reassigns ctx.appConfig via
  // onConfigUpdate, so a semanticPass block saved in Settings is consumed by
  // the NEXT extraction call without a server restart.
  const semanticPassInference = ctx.appConfig?.ai ? resolveSemanticPassInference(ctx.appConfig.ai) : undefined;
  const semanticPassRunner: SemanticPassRunner | undefined = semanticPassInference?.baseUrl
    ? (input) => {
        const liveInference = ctx.appConfig?.ai ? resolveSemanticPassInference(ctx.appConfig.ai) : semanticPassInference;
        return runSemanticFamilyPass(
          { store: ctx.store, client: createInferenceClient(liveInference), inference: liveInference,
            schemaContext: schemaContext(ctx.schemaRegistry, loadExtractionPrompt('semantic-family-draft').metadata.schema_refs ?? []),
            validateProtocol: draft => ctx.validator.validate(draft, 'https://computable-lab.com/schema/computable-lab/protocol.schema.yaml') },
          input,
        );
      }
    : undefined;
  const extractHandlers = createExtractHandlers(runner, ctx.store, ctx.schemaRegistry, ctx.validator, ctx.extractionMetrics!, auditService, semanticPassRunner);

  // Lazy device resolution: construction must never throw when
  // storageDevices is empty (DEFAULT_APP_CONFIG) — the device is resolved on
  // the first save()/loadBase64() instead. Legacy on-disk blobs stay readable.
  const ingestionBlobStore = new ArtifactBlobStore(
    ctx.storageService,
    'ingestion-artifacts',
    createArtifactBlobStoreRecorder(ctx.store),
    new LegacyArtifactBlobStore(ctx.workspaceRoot, join(ctx.recordsDir, '.ingestion-artifacts')),
  );
  let extractPaperClaims:PaperExtractor|undefined;
  ctx.paperClaimDrafts = new PaperClaimDrafts(ctx,new PaperSourceWorkbench(ctx,ingestionBlobStore),
    actor => createResolveSpine({exactOntologyMatches:true, localOboProvider:createLocalOboProvider(), ...(ctx.appConfig?.ontology?{ontology:ctx.appConfig.ontology}:{}),
      ...(ctx.sourceReads?{termProvider:createTermProvider(ctx.sourceReads.contextualStore(actor,actor))}:{})}),
    input => {if(!extractPaperClaims)throw Object.assign(new Error('Configure inference to extract paper claims.'),{status:503});return extractPaperClaims(input)});
  const ingestionHandlers = createIngestionHandlers(
    ctx.store,
    ingestionBlobStore,
    runner,
  );

  // Create meta handlers
  const repoConfig = ctx.appConfig ? getDefaultRepository(ctx.appConfig) ?? undefined : undefined;
  // Term minting writes into the same store the resolve spine's tier-1
  // reads from; the namespace gives minted IRIs a per-lab home.
  const vocabHandlers = createVocabHandlers(ctx.store, repoConfig?.namespace);
  const metaHandlers = createMetaHandlers({
    schemaRegistry: ctx.schemaRegistry,
    getRuleCount: () => ctx.lintEngine.ruleCount,
    ...(isGitRepoAdapter(ctx.repoAdapter) ? { gitRepoAdapter: ctx.repoAdapter } : {}),
    ...(repoConfig ? { repoConfig, namespace: repoConfig.namespace } : {}),
    storageMode: ctx.repositoryMode,
    dataDir: ctx.dataDir,
    workspaceRoot: ctx.workspaceRoot,
  });

  // Create protocol, execution, and measurement handlers
  const protocolHandlers = createProtocolHandlers(ctx);
  // The streaming protocol-ide endpoint needs the AI runtime (extractor +
  // LLM client) which is initialized later. Pass a holder that gets filled
  // in by initializeAiRuntime; until then, the streaming endpoint reports
  // "AI runtime not initialized" instead of crashing.
  const protocolIdeAiDeps: { current: { extractionService: unknown; llmClient: unknown; model?: string } | undefined } = { current: undefined };
  const protocolIdeHandlers = createProtocolIdeHandlers(
    ctx,
    protocolIdeAiDeps as Parameters<typeof createProtocolIdeHandlers>[1],
  );
  // Corpus-intake review surface (decision trees + subgraph proposals).
  // Reads ctx.extractionRunner lazily, so it is safe to create pre-AI-runtime.
  const protocolIntakeHandlers = createProtocolIntakeHandlers(ctx);
  const plannedRunHandlers = createPlannedRunHandlers(ctx);
  const componentHandlers = createComponentHandlers(ctx);
  const executionHandlers = createExecutionHandlers(ctx);
  const measurementHandlers = createMeasurementHandlers(ctx);

  // Lab-sync worker (test-your-food.com event sync). Inert unless
  // config.labSync.enabled && token (from env substitution) && baseUrl —
  // never fabricated (principles §9). Auto-start loop when configured.
  const labSyncCfg = ctx.appConfig?.labSync;
  const labSyncWorker = isLabSyncConfigured(labSyncCfg) && labSyncCfg
    ? new LabSyncWorker(ctx, labSyncCfg)
    : null;
  const labSyncHandlers = createLabSyncHandlers({ worker: labSyncWorker });
  if (labSyncWorker) {
    // Auto-start the loop when configured; stopped via fastify.close().
    void labSyncWorker.start().catch(err => {
      console.warn('lab-sync worker failed to start:', err instanceof Error ? err.message : err);
    });
    fastify.addHook('onClose', async () => {
      await labSyncWorker.stop().catch(() => undefined);
    });
  }

  // Create tool registry for dual-registration (MCP + agent)
  const toolRegistry = new ToolRegistry();

  // Register MCP server on /mcp (also populates toolRegistry)
  const mcpServer = await createMcpServer(ctx, toolRegistry);
  await fastify.register(mcpPlugin, { prefix: '/mcp', mcpServer,identity:ctx.localIdentityService,createServer:()=>createMcpServer(ctx) });

  // Create bio-source proxy handlers (uses populated toolRegistry)
  const biosourceHandlers = createBiosourceHandlers(toolRegistry);
  const foundryJobHandlers = createFoundryJobHandlers({
    workspaceRoot: ctx.workspaceRoot,
    toolRegistry,
  });

  // AI gateway proxy gate. If CLA_AI_GATEWAY_URL is set, every AI route is
  // reverse-proxied to that gateway instead of running in-process. Used by
  // the appliance to host LLM features in a separate proprietary service
  // (`cla-lab-ai-gateway`) while keeping AI feature parity for the kiosk.
  // When unset, behavior is identical to before — falls through to the
  // in-process aiHandlersImpl (when available) or deterministicAiHandlers.
  const aiGatewayUrl = process.env.CLA_AI_GATEWAY_URL?.trim() || undefined;
  const gatewayAiHandlers = aiGatewayUrl
    ? createGatewayAIHandlers(aiGatewayUrl)
    : undefined;
  const gatewayKnowledgeAIHandlers = aiGatewayUrl
    ? createGatewayKnowledgeAIHandlers(aiGatewayUrl)
    : undefined;
  const gatewayIngestionAIHandlers = aiGatewayUrl
    ? createGatewayIngestionAIHandlers(aiGatewayUrl)
    : undefined;
  const gatewayMaterialAIHandlers = aiGatewayUrl
    ? createGatewayMaterialAIHandlers(aiGatewayUrl)
    : undefined;
  const gatewayAiRecordDraftHandlers = aiGatewayUrl
    ? createGatewayAiRecordDraftHandlers(aiGatewayUrl)
    : undefined;
  const gatewayEventEditorFixHandlers = aiGatewayUrl
    ? createGatewayEventEditorFixHandlers(aiGatewayUrl)
    : undefined;
  if (aiGatewayUrl) {
    console.log(`AI gateway proxy enabled → ${aiGatewayUrl}`);
  }

  // Initialize AI runtime state and hot-reload on config changes.
  let aiHandlersImpl: ReturnType<typeof createAIHandlers> | undefined;
  let materialTaskCompile: MaterialTaskCompile | undefined;
  let compositionProposer:CompositionProposer|undefined;
  let knowledgeAIHandlersImpl: ReturnType<typeof createKnowledgeAIHandlers> | undefined;
  let ingestionAIHandlersImpl = createIngestionAIHandlers(undefined, ctx.store);
  let materialAIHandlersImpl = createMaterialAIHandlers(undefined, ctx.store);
  let aiIngestionHandlersImpl = createAiIngestionHandlers(undefined, undefined, ctx.store);
  let humanStepsHandlersImpl: HumanStepsHandlers | undefined;
  let aiRecordDraftHandlersImpl: ReturnType<typeof createAiRecordDraftHandlers> | undefined;
  let currentOrchestrator: import('./ai/types.js').AgentOrchestrator | undefined;
  let chatWarm:ChatWarmup|undefined;
  if(ctx.chatWarmChanges)ctx.chatWarmChanges.invalidate=()=>chatWarm?.invalidate();
  registerChatWarmRoutes(fastify,ctx,aiThreadsRoot,()=>chatWarm&&currentOrchestrator?{manager:chatWarm,orchestrator:currentOrchestrator}:undefined);
  fastify.addHook('onClose',async()=>{chatWarm?.close();});
  fastify.addHook('onRequest',async request=>{
    if(chatWarm && request.method==='POST' && request.url.split('?')[0]==='/api/auth/logout') {
      const {userId}=await ctx.localIdentityService.resolveRequestUser(request,{requireExplicitIdentity:true});
      if(userId)chatWarm.logout(userId);
    }
  });
  let currentWarmup: import('./ai/warm/PromptWarmupManager.js').PromptWarmupManager | undefined;
  let aiInfo: {
    chatThinkingBudgets?: Record<string, number>;
    available: boolean;
    inferenceUrl: string;
    model: string;
    provider?: string;
    error?: string;
  } | undefined;

  const initializeAiRuntime = async (appConfig: AppConfig | undefined) => {
    ctx.graphQueryService?.planner.configureModel(undefined);
    aiHandlersImpl = undefined;
    materialTaskCompile = undefined;
    compositionProposer = undefined;
    knowledgeAIHandlersImpl = undefined;
    ingestionAIHandlersImpl = createIngestionAIHandlers(undefined, ctx.store);
    materialAIHandlersImpl = createMaterialAIHandlers(undefined, ctx.store);
    aiIngestionHandlersImpl = createAiIngestionHandlers(undefined, undefined, ctx.store);
    aiRecordDraftHandlersImpl = undefined;
    currentOrchestrator = undefined;
    inquiryModel = undefined;
    currentWarmup = undefined;
    chatWarm?.close();chatWarm=undefined;
    protocolIdeAiDeps.current = undefined;
    aiInfo = undefined;

    const aiConfig = appConfig?.ai;
    if (!aiConfig?.inference?.baseUrl) {
      return;
    }

    const profile = resolveAiProfile(aiConfig);
    const inferenceConfig = profile.inference;
    const agentConfig = profile.agent ?? {};

    const probe = await testInferenceEndpoint(inferenceConfig.baseUrl, inferenceConfig.apiKey);
    aiInfo = {
      available: probe.available,
      inferenceUrl: inferenceConfig.baseUrl,
      model: inferenceConfig.model,
      ...(inferenceConfig.provider ? { provider: inferenceConfig.provider } : {}),
      ...(probe.error ? { error: probe.error } : {}),
    };

    if (!probe.available) {
      console.warn(`AI inference endpoint probe failed; initializing AI runtime anyway so request-time calls can retry: ${probe.error}`);
    }

    try {
      // The raw client serves background prompt warming; the activity-tracked
      // wrapper serves all interactive paths so the warmer can defer while
      // real requests are in flight.
      const rawInferenceClient = createInferenceClient(inferenceConfig);
      const activityTracker = createActivityTracker(()=>{chatWarm?.interrupt();return ctx.scientificWorkspace?.jobs.foreground()});
      const inferenceClient = withActivityTracking(rawInferenceClient, activityTracker);
      ctx.graphQueryService?.planner.configureModel({client:inferenceClient,model:inferenceConfig.model});
      const toolBridge = createToolBridge(toolRegistry);

      const warmupConfig = aiConfig.warmup ?? {};
      const warmupSettings = {
        // Warming targets llama.cpp-specific behavior (cache_prompt, /slots);
        // never enable it against plain OpenAI.
        enabled: (warmupConfig.enabled ?? false) && inferenceConfig.provider === 'openai-compatible',
        debounceMs: warmupConfig.debounceMs ?? 2000,
        slotPersistence: warmupConfig.slotPersistence ?? false,
        warmSlotId: warmupConfig.warmSlotId ?? 0,
        maxLibraryEntries: warmupConfig.maxLibraryEntries ?? 4,
        manifestPath: warmupConfig.manifestPath ?? 'var/compiled-contexts.json',
      };

      // A single-slot backend with graph-slot persistence cannot isolate private chat KV on disk.
      if((warmupConfig.chatEnabled ?? warmupConfig.enabled ?? false) && !warmupSettings.slotPersistence) {
        const backend=await verifiedChatBackend(inferenceConfig);
        if(backend) {
          chatWarm=new ChatWarmup(rawInferenceClient,inferenceConfig.model,backend,warmupSettings.debounceMs,
            ()=>activityTracker.inFlight()>0 || !!ctx.scientificWorkspace?.jobs.usingModel, async()=>await verifiedChatBackend(inferenceConfig)===backend);
          fastify.log.info({model:inferenceConfig.model},'Enabled memory-only next-turn chat warming');
        }
      }

      // Reuse the fully-wired extraction runner built above (populator + real
      // extractorFactory + library matcher). The earlier stub here crashed
      // AI runtime init because ExtractionRunnerService's guard requires
      // either candidatesByKind or a populator.
      // Mention resolvers are store-backed: a [[labware:LBW-...]] mention in
      // the prompt resolves to the actual record payload and rides into the
      // LLM's resolved-context block. These were `() => null` placeholders,
      // which made every prompt mention silently unresolvable.
      const fetchRecordPayload = async (id: string) =>
        (await ctx.store.get(id))?.payload as Record<string, unknown> | null ?? null;
      const placeholderDeps = {
        fetchMaterialSpec: fetchRecordPayload,
        fetchAliquot: fetchRecordPayload,
        fetchMaterial: fetchRecordPayload,
        fetchLabware: fetchRecordPayload,
        fetchProtocol: fetchRecordPayload,
        fetchGraphComponent: fetchRecordPayload,
        searchLabwareByHint: createLabwareLookup(ctx.store),
        // L2-P1-ABSENCE-PROBE-TIERS-1 (u1probe): the DEFINITION tier of the
        // two-tier absence probe — the labware-definition registry by display
        // name, probed only after the record tier misses, so a definition-only
        // labware is never falsely declared "not in this lab's records".
        // Wired here (the orchestrator deps the two absence call sites read),
        // not in the runChatbotCompile deps: the compile path never calls the
        // absence probe, so a slot there would be dead wiring.
        searchLabwareDefinitionsByHint: createLabwareDefinitionLookup(ctx.store),
        extractionService: runner,
        llmClient: inferenceClient,
        ...(compileOntologyResolver ? { ontologyResolver: compileOntologyResolver } : {}),
        ...(ctx.appConfig?.ontology ? { ontology: ctx.appConfig.ontology } : {}),
        ...(chatWarm?{chatWarmup:chatWarm}:{}),
        residentForChat:(records:Pick<AppContext['store'],'list'>)=>buildResidentContext(ctx.schemaRegistry,records,labProfileFor(ctx,appConfig)),
        residentContext: await buildResidentContext(ctx.schemaRegistry, ctx.store, labProfileFor(ctx, appConfig)),
        store: ctx.store,
        // L2-SUITE-A-uifix2 FIX2 (D1): the platform manifest registry —
        // the deck_layout model-output gap resolves a missing variantId
        // against the DECLARED variant titles (config/platforms/*.yaml)
        // and degrades to a plain-language choice wall from them.
        platformRegistry: ctx.platformRegistry,
        sequenceActionSchema: sequenceActionPromptSchema(ctx.schemaRegistry),
        sequenceOligoGuidance: await sequenceConfig('oligo-modifications'),
        validateSequenceAction: (request: unknown) => ctx.validator.validate(request, 'https://computable-lab.com/schema/bio/sequence-action.schema.yaml'),
        // The declarative material-layer policy: what a pick at a layer still
        // owes (a formulation owes a volume, an aliquot nothing) lives in the
        // registry, so the follow-up question is derived from data.
        materialProfiles: ctx.materialProfileRegistry,
        // The identity spine: lets a biologist's own words be resolved by the same
        // alias-first tier-0 lookup the UI and the compiler use.
        resolveSpine,
        // PB-CH-1: the declarative surfaces registry for the workspace-action
        // compiler (surface MEMBERSHIP is registry data, never a TS allow-list).
        // Validated on load; cheap (routes/surfaces.ts has the same precedent).
        surfaces: loadDefaultSurfacesRegistry(ctx.schemaDir),
        // HARNESS-SEQ-2 (OQ2 ruling): the ONE authorization door gates
        // workspace_action navigation targets (deny = TARGET_NOT_VISIBLE,
        // zero action). Same instance as the routes use — one door, one truth.
        authorizationService: ctx.authorizationService,
        // PB-CH-8: the ledger query host for the query_workstate_history intent.
        // Parts are re-evaluated PER QUERY: the journal re-reads its policy YAML
        // per call (hot-reload, verification 9), canonicalReadStore re-scans
        // per call (a run created after boot must be queryable), and the SPINE
        // IS RE-CREATED PER QUERY from that fresh read view (adversarial defect
        // 4: the boot-captured `resolveSpine` closure at :733 memoizes a
        // boot-time scan, so a post-boot record could resolve in store.get and
        // still miss term resolution). Composed exactly like
        // workstateDepsFromContext (workstateCompile.ts:207-231): tier-1 searches
        // the kinds the DECLARATIVE mapping can project, not the material-family
        // DEFAULT_KINDS. Canonical READ view only — the ledger never receives a
        // write-capable store.
        ledgerQuery: createLedgerQueryHost(() => {
          const readStore = canonicalReadStore(ctx);
          return {
            workspaceRoot: ctx.workspaceRoot,
            policyPath: journalPolicyPath(resolve(ctx.schemaDir)),
            store: readStore,
            resolveSpine: createResolveSpine({
              ...(ctx.appConfig?.ontology ? { ontology: ctx.appConfig.ontology } : {}),
              termProvider: createTermProvider(readStore),
              recordProvider: createRecordProvider(readStore, Object.keys(loadWorkstateTabKindMapping())),
            }),
            surfaces: loadDefaultSurfacesRegistry(ctx.schemaDir),
          };
        }),
        ...(assuranceThreshold !== undefined ? { assuranceThreshold } : {}),
      };
      
      const orchestrator = createAgentOrchestrator(
        inferenceClient,
        toolBridge,
        inferenceConfig,
        agentConfig,
        {
          ...placeholderDeps,
          componentDiscovery: () => discoverComponents(ctx,{view:'contracts'}),
          // PROTO-AI-12 §4 — the shadow-router block rides the same deps seam
          // as the rest of the AI config (ontology at :1055,
          // assuranceThreshold at :1065). MISSING block = fully OFF inside the
          // orchestrator; endpoints are DATA (config.yaml ai.shadowRouter),
          // never hardcoded.
          ...(appConfig?.ai?.shadowRouter ? { shadowRouter: appConfig.ai.shadowRouter } : {}),
        },
      );
      currentOrchestrator = orchestrator;
      const { completionText } = await import('./ai/completionText.js');
      inquiryModel = { client: inferenceClient, model: inferenceConfig.model,
        collectText: (request, stage) => completionText(inferenceClient, request, inferenceConfig, stage),
      };
      // Wire the orchestrator into the protocol-builder handlers (for draft endpoint).
      pbOrchestratorRef.current = orchestrator;
      currentWarmup = createPromptWarmupManager({
        // A graph prefill also occupies the local slot and supersedes any chat warm.
        inferenceClient: chatWarm ? inferenceClient : rawInferenceClient,
        cacheClient: warmupSettings.slotPersistence
          ? createLlamaCacheClient(inferenceConfig.baseUrl, inferenceConfig.apiKey)
          : undefined,
        tracker: activityTracker,
        model: inferenceConfig.model,
        settings: warmupSettings,
      });
      if (warmupSettings.enabled) {
        console.log(
          `AI prompt warming enabled (debounce ${warmupSettings.debounceMs}ms, ` +
          `slot persistence ${warmupSettings.slotPersistence ? 'on' : 'off'})`,
        );
        void currentWarmup.restoreLibraryAtBoot();
      }
      compositionProposer=createCompositionProposer(ctx,inferenceClient,inferenceConfig.model);
      materialTaskCompile = async (prompt, context, clarificationAnswers, surface, actor) => {
        if (context.runId && context.attachedProtocol?.revisionRef) {
          const {loadProtocolEquipment} = await import('./ai/protocolEquipment.js')
          await loadProtocolEquipment(ctx,actor,context).catch(()=>undefined)
        }
        return orchestrator.run({ prompt, context, clarificationAnswers, surface, ledgerActor: actor });
      };
      aiHandlersImpl = createAIHandlers(
        orchestrator,
        () => currentWarmup,
        // PB-CH-8 (OQ1 ruling): the ledger actor is the RESOLVED request user
        // (token > header, inactive refused) — the same resolution the drafts
        // and session-capture paths use (draftRoutes.ts:9, server.ts:824
        // precedent). Unresolved ⇒ null ⇒ the ledger REFUSES the read.
        async (request) => (await ctx.localIdentityService.resolveRequestUser(request)).userId,
        new CreationJourneyCheckpoint(aiThreadsRoot, ctx.store),
        new ChatTaskService(ctx, aiThreadsRoot,materialTaskCompile),
      );
      ingestionAIHandlersImpl = createIngestionAIHandlers(orchestrator, ctx.store);
      materialAIHandlersImpl = createMaterialAIHandlers(orchestrator, ctx.store);
      aiIngestionHandlersImpl = createAiIngestionHandlers(inferenceClient, inferenceConfig.model, ctx.store);
      humanStepsHandlersImpl = createHumanStepsHandlers(inferenceClient, inferenceConfig.model, ctx.store);
      // Make the AI runtime available to the protocol-ide streaming endpoint.
      protocolIdeAiDeps.current = {
        extractionService: runner,
        llmClient: inferenceClient,
        ...(inferenceConfig.model ? { model: inferenceConfig.model } : {}),
      };
      aiRecordDraftHandlersImpl = createAiRecordDraftHandlers(
        ctx.schemaRegistry,
        ctx.uiSpecLoader,
        appConfig,
      );

      extractPaperClaims = paperExtractor(inferenceClient,inferenceConfig);
      const knowledgeAgentConfig: typeof agentConfig = {
        ...agentConfig,
        systemPromptPath: 'prompts/knowledge-extraction-agent.md',
      };
      knowledgeAIHandlersImpl = createKnowledgeAIHandlers(
        inferenceClient,
        toolBridge,
        inferenceConfig,
        knowledgeAgentConfig,
        ctx.predicateRegistry?.formatForPrompt() ?? '',
      );

      aiInfo = {
        available: true,
        ...(inferenceConfig.chatThinkingBudgets ? {chatThinkingBudgets: inferenceConfig.chatThinkingBudgets} : {}),
        inferenceUrl: inferenceConfig.baseUrl,
        model: inferenceConfig.model,
        ...(inferenceConfig.provider ? { provider: inferenceConfig.provider } : {}),
      };

      console.log(`AI agent initialized (model: ${inferenceConfig.model}, tools: ${toolRegistry.size})`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      aiInfo = {
        available: false,
        inferenceUrl: inferenceConfig.baseUrl,
        model: inferenceConfig.model,
        ...(inferenceConfig.provider ? { provider: inferenceConfig.provider } : {}),
        error: message,
      };
      console.warn(`AI agent disabled — initialization failed: ${message}`);
    }
  };

  await initializeAiRuntime(ctx.appConfig);

  const aiUnavailableMessage = () => {
    if (!ctx.appConfig?.ai?.inference?.baseUrl) {
      return 'AI is not configured. Open Settings and add provider, model, and API key.';
    }
    return aiInfo?.error
      ? `AI is currently unavailable: ${aiInfo.error}`
      : 'AI is currently unavailable. Check provider, model, API key, and endpoint.';
  };

  // Deterministic-only fallback: lets the /event-editor "Precompile" mode
  // reach the chatbot-compile pipeline even when no LLM is configured.
  const deterministicAiHandlers = createDeterministicOnlyAIHandlers({
    unavailableMessage: aiUnavailableMessage,
    runDeterministic: async ({ prompt, context, attachments, onEvent }) => {
      const ctxMentions = Array.isArray(context?.mentions) ? context.mentions : undefined;
      const ctxLabwares = Array.isArray(context?.labwares) ? context.labwares : undefined;
      return runChatbotCompile({
        prompt,
        ...(attachments ? { attachments } : {}),
        ...(ctxMentions ? { mentions: ctxMentions } : {}),
        ...(ctxLabwares ? { editorLabwares: ctxLabwares } : {}),
        deterministicOnly: true,
        deps: {
          extractionService: runner,
          llmClient: null,
          searchLabwareByHint: createLabwareLookup(ctx.store),
          ...(compileOntologyResolver ? { ontologyResolver: compileOntologyResolver } : {}),
          store: ctx.store,
          ...(assuranceThreshold !== undefined ? { assuranceThreshold } : {}),
        },
        onPassEvent: (event) => {
          if (event.type !== 'pass_started') return;
          try {
            onEvent({ type: 'status', message: `Running ${event.pass_id}…` });
          } catch { /* ignore */ }
        },
      });
    },
  });

  const aiHandlers: AIHandlers = {
    async draftEvents(request, reply) {
      const impl = gatewayAiHandlers ?? aiHandlersImpl ?? deterministicAiHandlers;
      return impl.draftEvents(request, reply);
    },
    async draftEventsStream(request, reply) {
      const impl = gatewayAiHandlers ?? aiHandlersImpl ?? deterministicAiHandlers;
      return impl.draftEventsStream(request, reply);
    },
    async assistStream(request, reply) {
      const impl = gatewayAiHandlers ?? aiHandlersImpl ?? deterministicAiHandlers;
      return impl.assistStream(request, reply);
    },
    async warmContext(request, reply) {
      // Warming targets the local llama.cpp server's KV cache — never the
      // cloud gateway, whose caching is out of our hands.
      const impl = aiHandlersImpl ?? deterministicAiHandlers;
      return impl.warmContext(request, reply);
    },
    async warmContextStatus(request, reply) {
      const impl = aiHandlersImpl ?? deterministicAiHandlers;
      return impl.warmContextStatus(request, reply);
    },
  };

  const knowledgeAIHandlers: KnowledgeAIHandlers = {
    async extractKnowledge(request, reply) {
      if (gatewayKnowledgeAIHandlers) return gatewayKnowledgeAIHandlers.extractKnowledge(request, reply);
      if (!knowledgeAIHandlersImpl) {
        reply.status(503);
        return { error: 'AI_UNAVAILABLE', message: aiUnavailableMessage() };
      }
      return knowledgeAIHandlersImpl.extractKnowledge(request, reply);
    },
    async extractKnowledgeStream(request, reply) {
      if (gatewayKnowledgeAIHandlers) return gatewayKnowledgeAIHandlers.extractKnowledgeStream(request, reply);
      if (!knowledgeAIHandlersImpl) {
        reply.status(503);
        await reply.send({ error: 'AI_UNAVAILABLE', message: aiUnavailableMessage() });
        return;
      }
      return knowledgeAIHandlersImpl.extractKnowledgeStream(request, reply);
    },
  };

  const aiRecordDraftHandlers: AiRecordDraftHandlers = {
    async draftRecord(request, reply) {
      if (gatewayAiRecordDraftHandlers) return gatewayAiRecordDraftHandlers.draftRecord(request, reply);
      if (!aiRecordDraftHandlersImpl) {
        reply.status(503);
        return { success: false, error: 'AI_UNAVAILABLE', message: aiUnavailableMessage() };
      }
      return aiRecordDraftHandlersImpl.draftRecord(request, reply);
    },
  };

  // Create config handlers — always available so the UI can add repos
  // even when no config.yaml exists yet (it will be created on first PATCH).
  const configHandlers = new ConfigHandlers(
    ctx.configPath ?? resolve(process.cwd(), 'config.yaml'),
    ctx.appConfig ?? { ...DEFAULT_APP_CONFIG },
    async (updated) => {
      ctx.appConfig = updated;
      await initializeAiRuntime(updated);
    },
    () => aiInfo,
    // Fail closed on unknown policy bundle ids: validate lab.policyBundleId
    // against the live bundle catalog loaded from schema/core/policy-bundles/.
    () => ctx.policyBundleService.listBundles().map((b) => b.id),
    // Bundle-switch authorization + audit: any PATCH /config attempt carrying
    // lab.policyBundleId requires an admin actor; accepted switches are
    // audited. Resolve explicit identity here as on /settings/lab; an implicit
    // local-user fallback must never authorize a policy change.
    {
      resolveActor: async (request) => {
        const resolved = await ctx.localIdentityService.resolveRequestUser(request, { requireExplicitIdentity: true });
        const token = request.headers['x-cl-session'];
        const verified = typeof token === 'string' && await ctx.sessionStore.resolve(token) === resolved.userId;
        return { userId: verified ? resolved.userId : null, isSystem: false };
      },
      isAdmin: async (actor) => {
        if (actor.isSystem || actor.userId === LOCAL_ADMIN_USER_ID) return true;
        if (!actor.userId) return false;
        return (await ctx.store.list({kind:'role-grant'})).some(g => {
          const grant = g.payload as Record<string,unknown>;
          return grant.userId === actor.userId && !grant.lifecycleId && Array.isArray(grant.roles) && grant.roles.includes('admin');
        });
      },
      appendAudit: async ({ from, to, actor }) => {
        await auditService.append({
          actor,
          action: 'policy_bundle_changed',
          subjectType: 'config',
          subjectId: 'lab.policyBundleId',
          data: { from, to },
        });
      },
    },
  );

  // Standalone ChatGPT-style chat — resolves the AI endpoint live from the
  // current appConfig (activeProfile / named profiles), so profile switches
  // made via the UI take effect on the next message without a restart.
  const chatHandlers = new ChatHandlers({
    getAppConfig: () => ctx.appConfig,
  });

  // Identity / groups / sharing convenience endpoints — reuse the live
  // LocalIdentityService + AuthorizationService that already enforce access.
  const identityHandlers = createIdentityHandlers({
    store: ctx.store,
    identityService: ctx.localIdentityService,
    authorizationService: ctx.authorizationService,
    credentialStore: ctx.credentialStore,
  });

  const authHandlers = createAuthHandlers({
    store: ctx.store,
    credentialStore: ctx.credentialStore,
    sessionStore: ctx.sessionStore,
    identityService: ctx.localIdentityService,
  });

  // Create run-centered draft/accept handlers
  const runDraftHandlers = createRunDraftHandlers({
    store: ctx.store,
    contextAssembler: runContextAssembler,
    validator: ctx.validator,
    lintEngine: ctx.lintEngine,
    getOrchestrator: () => currentOrchestrator,
    getWarmup: () => currentWarmup,
  });

  // Bind the record-mutation warm hook now that the context assembler exists.
  requestRunWarm = createRunWarmRequester({
    contextAssembler: runContextAssembler,
    getOrchestrator: () => currentOrchestrator,
    getWarmup: () => currentWarmup,
  });

  const relatedRecordsHandlers = createRelatedRecordsHandlers(ctx.store);
  const recordSearchHandlers = createRecordSearchHandlers(
    ctx.store,
    ctx.appConfig ?? DEFAULT_APP_CONFIG,
    ctx.schemaRegistry,
  );
  const readinessHandlers = createReadinessHandlers(ctx);
  const procurementHandlers = createProcurementHandlers(ctx.store);

  // Prompt-template registry (always available, synchronous load)
  const { getPromptTemplateRegistry } = await import('./registry/PromptTemplateRegistry.js');
  const promptTemplateHandlers = createPromptTemplateHandlers(getPromptTemplateRegistry());

  // Ontology-term registry (always available, synchronous load)
  const ontologyTermHandlers = createOntologyTermHandlers(getOntologyTermRegistry());

  // Verb-action-map registry (always available, synchronous load)
  const verbActionMapHandlers = createVerbActionMapHandlers(getVerbActionMap());

  // Predicate registry — exposes the curated RO predicate list to the UI
  // wizard. Tolerant of a missing registry; handler returns 503 in that case.
  const predicatesHandlers = createPredicatesHandlers(ctx.predicateRegistry);

  // Best-effort bridge to the cl-appliance Corpus Service (THE MOAT). Reads
  // corpus config live per-request so enabling via env/config takes effect
  // without a restart. Always mounted; the handler itself returns
  // {ok:false,error:'corpus.disabled'} when disabled.
  const corpusHandlers = createCorpusHandlers({
    getAppConfig: () => ctx.appConfig,
  });

  // External storage devices (S3 / NAS / USB) — browse, later acquire.
  const storageHandlers = createStorageHandlers(ctx);
  const gcPreviewHandlers = createGcPreviewHandlers(ctx);

  // Analysis record CRUD.
  const analysisHandlers = createAnalysisHandlers(ctx);

  // Per-study workspace state — sidecar YAML at
  // records/studies/<id>/workspace.yaml. Carries UI shape (open tabs,
  // pane widths, right-pane mode), not scientific data.
  const workspaceHandlers = createWorkspaceHandlers(
    ctx.workspaceRoot,
    ctx.recordsDir,
  );

  // Streams binary artifact files (e.g. PDF bytes) to the workspace
  // viewer. Phase 5 (PDF viewer) is the first consumer; future artifact
  // kinds with binary bodies can use the same endpoint.
  const artifactBlobHandlers = createArtifactBlobHandlers(
    ctx.store,
    ctx.workspaceRoot,
  );

  // Free-floating vendor-pdf blobs resolve under the same workspace root as
  // artifacts, so the SAME expression must be passed here (never hardcode).
  const vendorPdfBlobHandlers = createVendorPdfBlobHandlers({
    recordStore: ctx.store,
    workspaceRoot: ctx.workspaceRoot,
  });

  // Register API routes with /api prefix
  await fastify.register(async (instance) => {
    // The AI read route reads the SAME settings-filled holder the protocol-ide
    // streaming endpoint uses, lazily at request time, so a settings change or
    // an initializeAiRuntime re-entry is always honored. No eager capture.
    registerSequenceRoutes(instance, ctx, toolRegistry, { getAiDeps: () => { const c = protocolIdeAiDeps.current; return c?.llmClient ? { llmClient: c.llmClient as OligoAiReadClient, ...(c.model ? { model: c.model } : {}) } : undefined; } });
    registerDraftRoutes(instance, ctx);
    registerSourceRetrievalRoutes(instance,ctx);
    registerKnowledgeLoop(instance,ctx);
    registerPaperIntakeRoutes(instance,ctx,ingestionBlobStore);
    registerVendorProductIntakeRoutes(instance, ctx);
    registerGcReviewRoutes(instance, ctx);
    const routeOpts: import('./api/routes.js').RouteOptions = {
      recordHandlers,
      // labware-definition search's second source; the route has no other reader.
      recordStore: ctx.store,
      recordSearchHandlers,
      relatedRecordsHandlers,
      schemaHandlers,
      validationHandlers,
      uiHandlers,
      gitHandlers,
      treeHandlers,
      libraryHandlers,
      ontologyHandlers,
      resolveHandlers,
      vocabHandlers,
      vendorSearchHandlers,
      vendorDocumentHandlers,
      vendorExaHandlers,
      chemistryHandlers,
      ingestionHandlers,
      tagHandlers,
      materialPrepHandlers,
      materialLifecycleHandlers,
      materialProfileHandlers,
      inventoryShelfHandlers,
      extractProtocolHandlers,
      protocolBuilderHandlers,
      checkinHandlers,
      semanticsHandlers,
      runWorkspaceHandlers,
      runSheetHandlers,
      runDraftHandlers,
      platformHandlers,
      labSettingsHandlers,
      ownershipPolicyHandlers,
      permissionsHandlers,
      lifecycleHandlers,
      signatureHandlers,
      workspaceContextAccessHandlers,
      metaHandlers,
      protocolHandlers,
      protocolIdeHandlers,
      protocolIntakeHandlers,
      plannedRunHandlers,
      componentHandlers,
      executionHandlers,
      measurementHandlers,
      biosourceHandlers,
      foundryJobHandlers,
      readinessHandlers,
      procurementHandlers,
      promptTemplateHandlers,
      ontologyTermHandlers,
      verbActionMapHandlers,
      predicatesHandlers,
      workspaceHandlers,
      artifactBlobHandlers,
      vendorPdfBlobHandlers,
      corpusHandlers,
      storageHandlers,
      gcPreviewHandlers,
      analysisHandlers,
      schemaCount: () => ctx.schemaRegistry.size,
      ruleCount: () => ctx.lintEngine.ruleCount,
      uiSpecCount: () => ctx.uiSpecLoader.size(),
      // POST /api/admin/reload — re-read schemas/lint/UI specs over the LIVE instances so a YAML
      // change no longer needs a restart (Brad 2026-11-12). Boot-only surfaces are reported back.
      reloadSurface: () =>
        reloadSchemaSurface({
          schemaDir: ctx.schemaDir,
          schemaRegistry: ctx.schemaRegistry,
          validator: ctx.validator,
          lintEngine: ctx.lintEngine,
          uiSpecLoader: ctx.uiSpecLoader,
          bootedAt,
        }),
    };
    routeOpts.aiHandlers = aiHandlers;
    routeOpts.aiThreadHandlers = aiThreadHandlers;
    routeOpts.pendingIntentHandlers = pendingIntentHandlers;
    routeOpts.jsonLdSearchHandlers = jsonLdSearchHandlers;
    routeOpts.graphSearchHandlers = graphSearchHandlers;
    // Phase-1 fix-it chat: streams worker-Qwen-backed diagnoses for AI
    // previews the user thinks are wrong. Always mounted — config (worker
    // base URL / model) is read per-request from env, so this works without
    // an AI runtime configured for the main draft loop. When the AI
    // gateway is configured, every fix-it route reverse-proxies there.
    routeOpts.eventEditorFixHandlers = gatewayEventEditorFixHandlers ?? createEventEditorFixHandlers({
      workspaceRoot: ctx.workspaceRoot,
    });
    routeOpts.knowledgeAIHandlers = knowledgeAIHandlers;
    routeOpts.ingestionAIHandlers = gatewayIngestionAIHandlers ?? ingestionAIHandlersImpl;
    routeOpts.aiIngestionHandlers = aiIngestionHandlersImpl;
    if (humanStepsHandlersImpl !== undefined) {
      routeOpts.humanStepsHandlers = humanStepsHandlersImpl;
    }
    routeOpts.materialAIHandlers = gatewayMaterialAIHandlers ?? materialAIHandlersImpl;
    routeOpts.aiRecordDraftHandlers = aiRecordDraftHandlers;
    routeOpts.extractHandlers = extractHandlers;
    if (aiInfo) routeOpts.aiInfo = aiInfo;
    routeOpts.getAiInfo = () => aiInfo;
    routeOpts.configHandlers = configHandlers;
    routeOpts.chatHandlers = chatHandlers;
    routeOpts.identityHandlers = identityHandlers;
    routeOpts.authHandlers = authHandlers;
    routeOpts.labSyncHandlers = labSyncHandlers;
    // Spec-sheet extraction: mounted unconditionally; Exa config is read live
    // per request so a key added in config takes effect without a restart.
    routeOpts.specSheetHandlers = createSpecSheetHandlers({ getAppConfig: () => ctx.appConfig });
    instance.get('/transactions/status', async () => ctx.store.transactionStatus());
    installHttpDecisions(ctx,routeOpts);
    registerRoutes(instance, routeOpts);
    registerGovernance(instance, ctx);
    if (ctx.reliance) registerUse(instance,ctx.reliance);
    
    // Protocol Steps Routes (CRUD for protocol step sub-graphs, settings, etc.)
    {
      const { registerProtocolStepsRoutes } = await import('./api/routes/protocol-steps.js');
      registerProtocolStepsRoutes(instance, ctx);
    }

    // Extraction Protocol Steps Routes
    {
      const { registerExtractionProtocolStepsRoutes } = await import('./api/routes/extraction-protocol-steps.js');
      registerExtractionProtocolStepsRoutes(instance, ctx);
    }

    // Scientist-Intent Compile Routes (small-LLM portable protocol YAML → EVG)
    {
      const { registerIntentCompileRoutes } = await import('./api/handlers/IntentCompileHandlers.js');
      registerIntentCompileRoutes(instance, ctx);
    }

    // Scientist-Intent Compile-From-Prompt (chat-first one-shot localization)
    {
      const { registerIntentCompileFromPromptRoutes } = await import('./api/handlers/IntentCompileFromPromptHandlers.js');
      registerIntentCompileFromPromptRoutes(instance, ctx);
    }

    // Scientist-Intent Accept (persist accepted local-protocol from one-shot macro)
    {
      const { registerIntentAcceptRoutes } = await import('./api/handlers/IntentAcceptHandlers.js');
      registerIntentAcceptRoutes(instance, ctx);
    }

    // Scientist-Intent Training-Pair (whole accepted flow → corpus moat, macro-focused)
    {
      const { registerIntentTrainingPairRoutes } = await import('./api/handlers/IntentTrainingPairHandlers.js');
      registerIntentTrainingPairRoutes(instance, ctx);
    }

    // Run Execution Routes (planned → in_progress → completed lifecycle)
    {
      const { registerRunExecutionRoutes } = await import('./api/routes/run-execution.js');
      registerRunExecutionRoutes(instance, ctx);
    }

    // Biological Types Routes (declarative measure registry — phase B)
    {
      const { registerBiologicalTypesRoutes } = await import('./api/routes/biological-types.js');
      registerBiologicalTypesRoutes(instance, ctx);
    }

    // Lab Profile Routes (declarative lab identity — phase 1.2)
    {
      const { registerLabProfileRoutes } = await import('./api/routes/lab-profile.js');
      registerLabProfileRoutes(instance, ctx);
    }

    // Surfaces Routes (declarative work-surface registry — phase 2.2)
    {
      const { registerSurfacesRoutes } = await import('./api/routes/surfaces.js');
      registerSurfacesRoutes(instance, ctx);
      const { registerProtocolSourceWorkbenchRoutes } = await import('./api/routes/protocol-source-workbench.js');
      const { extractSourceFamily } = await import('./ingestion/SourceFamilyExtractor.js');
      const {registerDocumentLibrary} = await import('./api/routes/document-library.js');
      const version=loadExtractionPrompt('protocol-source-family').metadata.version
      const extract=async (source:import('./ingestion/SourceFamilyExtractor.js').SourceDocument)=>{
        if (!ctx.appConfig?.ai) throw new Error('AI source extraction is not configured')
        const inference=resolveAiProfile(ctx.appConfig.ai).inference
        return extractSourceFamily({ client: createInferenceClient(inference), inference, schemas: ctx.schemaRegistry, validate: ctx.validator.validate.bind(ctx.validator) }, source)
      }
      const model=ctx.appConfig?.ai && resolveAiProfile(ctx.appConfig.ai).inference?.model
      await instance.register(async child=>{await registerDocumentLibrary(child,ctx,vendorSearchHandlers,model?{model,version,extract}:undefined,ingestionBlobStore)})
      registerProtocolSourceWorkbenchRoutes(instance, ctx, vendorSearchHandlers, {
        extractionVersion: version,
        extract: async (source,actor,revision) => {
          const workspace=ctx.scientificWorkspace
          const cached=workspace?.cached(actor,source.id,revision)
          if(cached)return cached
          const done=workspace?.jobs.foreground()
          try{return await extract(source)}finally{done?.()}
        },
        semantic: async (candidateRecordId, draftRecordId) => {
          if (!semanticPassRunner) throw new Error('Protocol drafting is not configured');
          const result = await semanticPassRunner({ candidateRecordId, draftRecordId, stream: true });
          if (!result.ok) { reportValidation(result.message); throw new Error(result.message); }
          return result.recordId;
        },
      });
    }

    // Workspace-session Routes (persistent, cross-device workspace session —
    // tmux-style attach: the same open tabs on every device).
    {
      const { registerWorkspaceSessionRoutes } = await import('./api/routes/workspace-session.js');
      registerWorkspaceSessionRoutes(instance, ctx);
    }

    // Durable conversation tasks share the existing AI storage root. Their
    // revisioned lifecycle remains independent of workspace tab snapshots.
    {
      const { registerAgentRuntimeRoutes } = await import('./api/routes/agent-runtime.js');
      registerAgentRuntimeRoutes(instance, ctx, { rootDir: aiThreadsRoot });
      const {registerComponentDiscoveryRoutes} = await import('./api/routes/component-discovery.js');
      registerComponentDiscoveryRoutes(instance,ctx);
      const {assertRequiredJourneys}=await import('./journeys/PresentationRegistry.js');
      await assertRequiredJourneys(ctx);
      const {registerJourneyViewRoutes}=await import('./api/routes/journey-views.js');
      registerJourneyViewRoutes(instance,ctx,aiThreadsRoot);
      const { registerCllRoutes } = await import("./api/routes/cll.js");
      registerCllRoutes(instance, async request => {
        const settings=ctx.policyBundleService.resolveSettings(ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_APP_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX');
        return (await ctx.localIdentityService.resolveRequestUser(request, {
          requireExplicitIdentity:true,
          requireSessionIdentity: request.routeOptions.url?.endsWith('/cll/review/status') === true ||
            (settings.requireVerifiedSessionIdentity==='deny' && request.routeOptions.url?.includes('/cll/review/')===true),
        })).userId;
      }, () => inquiryModel, ctx);
      if (process.env.CL_PI_WEB === '1') {
        const { registerPi } = await import(new URL('../../pi-lab/web/routes.mjs', import.meta.url).href);
        const { contentHash } = await import('./revisions/RecordRevisionService.js');
        const { resolvePiSelection, piAnalysisInput } = await import('./agent-runtime/PiSelection.js');
        registerPi(instance, async (req: import('fastify').FastifyRequest) =>
          (await ctx.localIdentityService.resolveRequestUser(req, { requireSessionIdentity: true })).userId,
          undefined, (actor: string, selection: unknown) => resolvePiSelection(ctx, actor, selection),
          join(ctx.dataDir, 'chat-history', contentHash(ctx.workspaceRoot)),
          (actor: string, id: string, rows: boolean) => piAnalysisInput(ctx, actor, id, rows));
      }
      const { registerMaterialTaskRoutes } = await import('./api/routes/material-tasks.js');
      registerMaterialTaskRoutes(instance, ctx, aiThreadsRoot, () => materialTaskCompile,()=>compositionProposer,()=>inquiryModel);
    }

    // Protocol Evolution Routes (need ctx access)
    instance.get('/protocols/:id/evolution-suggestions', async (request, reply) => {
      try {
        const { createProtocolEvolutionService } = await import('./services/ProtocolEvolutionService.js');
        const protocolId = (request.params as { id: string }).id;
        const evolutionService = createProtocolEvolutionService(ctx);
        const analysis = await evolutionService.analyzeProtocolEvolution(protocolId);
        return reply.send(analysis);
      } catch (error) {
        console.error('Error analyzing protocol evolution:', error);
        return reply.status(500).send({ 
          error: error instanceof Error ? error.message : 'Failed to analyze protocol evolution' 
        });
      }
    });
    
    instance.post('/protocols/:id/evolve', async (request, reply) => {
      try {
        const { createProtocolEvolutionService } = await import('./services/ProtocolEvolutionService.js');
        const protocolId = (request.params as { id: string }).id;
        const body = request.body as { suggestionId: string; changes: Array<{ stepOrdinal: number; proposedAction: string; rationale: string }>; userNotes?: string };
        const evolutionService = createProtocolEvolutionService(ctx);
        const result = await evolutionService.createProtocolVersion(
          protocolId,
          body.suggestionId,
          body.changes,
          body.userNotes
        );
        return reply.send(result);
      } catch (error) {
        console.error('Error creating protocol version:', error);
        return reply.status(500).send({ 
          error: error instanceof Error ? error.message : 'Failed to create protocol version' 
        });
      }
    });
  }, { prefix: '/api' });

  // Rebuild library index on startup
  try {
    await libraryHandlers.rebuildIndex();
    console.log('Library index built');
  } catch (err) {
    console.warn('Failed to build library index:', err);
  }

  return fastify;
}

/**
 * Start the server.
 */
export async function startServer(
  basePath: string,
  config: ServerConfig = {}
): Promise<void> {
  const opts = { ...DEFAULT_CONFIG, ...config };
  
  try {
    // Initialize app
    const ctx = await initializeApp(basePath, config);
    
    // Create server
    const fastify = await createServer(ctx, config);
    
    // Start listening
    await fastify.listen({
      port: opts.port,
      host: opts.host,
    });
    
    console.log(`Server listening on http://${opts.host}:${opts.port}`);
    console.log(`Schemas loaded: ${ctx.schemaRegistry.size}`);
    console.log(`UI specs loaded: ${ctx.uiSpecLoader.size()}`);
    console.log(`Lint rules loaded: ${ctx.lintEngine.ruleCount}`);
    
    // Handle shutdown
    const shutdown = async () => {
      console.log('\nShutting down...');
      await fastify.close();
      process.exit(0);
    };
    
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

/**
 * CLI entry point.
 */
async function main() {
  const basePath = process.env.APP_BASE_PATH || process.cwd();
  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
  const host = process.env.HOST || '0.0.0.0';
  
  await startServer(basePath, {
    port,
    host,
  });
}

// Run if executed directly
// Note: ESM doesn't have require.main, use import.meta instead
const isMain = process.argv[1]?.endsWith('server.js') || 
               process.argv[1]?.endsWith('server.ts');

if (isMain) {
  main().catch(console.error);
}
