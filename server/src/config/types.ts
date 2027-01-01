/**
 * Configuration types for computable-lab server.
 * 
 * These types define the structure of config.yaml and provide
 * type-safe access to server configuration.
 */
import type { StorageDeviceConfig } from '../storage/types.js'

/**
 * Top-level server configuration.
 */
export interface AppConfig {
  server: ServerConfig;
  schemas: SchemaConfig;
  repositories: RepositoryConfig[];
  transactions?: { publicationMode?: 'enabled' | 'read-only' };
  provenanceRetrieval?: {stage?:string;featureVersion?:string;readerEnabled?:boolean;indexEnabled?:boolean;historicalReaderEnabled?:boolean};
  graphQueries?: {stage?:string;featureVersion?:string;readerEnabled?:boolean;operators?:string[]};
  /**
   * External storage devices (S3 bucket/NAS, or local mount such as a USB
   * stick). Large raw instrument data lives here, referenced from git records.
   */
  storageDevices?: StorageDeviceConfig[];
  ai?: AIConfig;
  execution?: ExecutionConfig;
  lab?: LabConfig;
  integrations?: IntegrationsConfig;
  labSync?: LabSyncConfig;
  ontology?: OntologyConfig;
  corpus?: CorpusConfig;
  /**
   * GC-5: analysis execution configuration. `python` is the DECLARED
   * interpreter for analysis runs — step 1 of the GC-1 resolution order
   * (config-declared → env CLA_ANALYSIS_PYTHON → the declared last-resort).
   * The value lives in CONFIG DATA (gitignored config.yaml), never in code:
   * no venv path literal exists in the runner.
   */
  analysis?: AnalysisConfig;
}

/**
 * GC-5 — analysis execution configuration (GC-1 F18 resolution order, step 1).
 * Every field optional: an absent block means "no declared interpreter" and
 * the runner falls through to the env var / declared last-resort exactly as
 * today.
 */
export interface AnalysisConfig {
  workflowVersions?: Record<string,string>;
  /**
   * Declared analysis interpreter path (e.g. a provisioned venv's python).
   * CONFIG DATA — the venv path itself is gitignored and never a code literal.
   */
  python?: string;
}

/**
 * Ontology resolution configuration.
 *
 * Controls the on-box OAK ontology service tier of the resolve() spine.
 * When `serviceUrl` is unset (bare computable-lab, no appliance), the local
 * OAK tier is skipped and resolution falls back to records + remote OLS4.
 */
export interface OntologyConfig {
  /**
   * URL of the on-box OAK ontology HTTP service (e.g. "http://127.0.0.1:8766").
   * Appliance-only. Unset ⇒ local OAK tier disabled. Falls back to the
   * CLA_ONTOLOGY_SERVICE_URL env var when not set here.
   */
  serviceUrl?: string;
  /**
   * Which local OAK ontologies to query, by key
   * (default: chebi, go, ncit, uberon, ncbitaxon — the bundled snapshots).
   */
  localOntologies?: string[];
  /** Per-request timeout against the local ontology service (ms, default 1500). */
  timeoutMs?: number;
}

/**
 * cl-appliance Corpus Service configuration (THE MOAT).
 *
 * When enabled, the server POSTs anonymized (prompt → confirmed event graph)
 * pairs to the corpus service for training data. Default: disabled (opt-in via
 * config.yaml or env).
 */
export interface CorpusConfig {
  /**
   * Master switch (default false). Can also be flipped via CLA_CORPUS_ENABLED.
   */
  enabled?: boolean;
  /**
   * Base URL of the cl-appliance corpus service
   * (default "http://127.0.0.1:8790"). Can be overridden via CLA_CORPUS_URL.
   */
  serviceBaseUrl?: string;
}

export type ExecutionMode = 'local' | 'remote' | 'hybrid';
export type AdapterExecutionMode = 'local' | 'remote';

export type MaterialTrackingMode = 'relaxed' | 'tracked';

export interface MaterialTrackingConfig {
  mode: MaterialTrackingMode;
  allowAdHocEventInstances: boolean;
}

export interface LabConfig {
  materialTracking: MaterialTrackingConfig;
  policyBundleId?: string;
}

export interface IntegrationsConfig {
  serpapi?: { apiKey?: string }
  semanticScholar?: { apiKey?: string }
  openalex?: { apiKey?: string }
  exa?: ExaConfig;
}

/**
 * test-your-food.com <-> Computable Lab event sync configuration
 * (specs/lab-sync-api.md). HTTP synchronizes meaning, Git preserves history.
 * The worker is disabled unless `enabled` is true AND `token` resolves to a
 * non-empty value (the ${TYF_LAB_TOKEN} substitution yields '' when unset —
 * the shared secret never lives in config.yaml or code).
 */
export interface LabSyncConfig {
  enabled?: boolean;
  /** Website API base URL (e.g. https://test-your-food.com/api). */
  baseUrl?: string;
  /** Shared secret for X-LAB-TOKEN. Must come from env substitution. */
  token?: string;
  /** Interval between poll cycles when long-polling is not holding (seconds). */
  pollSeconds?: number;
  /** Long-poll hold time per request (0-60, website cap). */
  longPollWaitSeconds?: number;
}

export type ExaSearchType = 'auto' | 'fast' | 'instant' | 'deep' | 'deep-reasoning';
export type ExaContentMode = 'highlights' | 'text' | 'summary';

export interface ExaConfig {
  enabled?: boolean;
  apiKey?: string;
  baseUrl?: string;
  defaultSearchType?: ExaSearchType;
  defaultContentMode?: ExaContentMode;
  defaultMaxCharacters?: number;
  userLocation?: string;
  timeoutMs?: number;
}

/**
 * Execution provider routing configuration.
 */
export interface ExecutionConfig {
  /** Global execution mode default. */
  mode: ExecutionMode;
  /** Optional per-adapter override used when mode is hybrid. */
  adapters?: Record<string, AdapterExecutionMode>;
}

/**
 * A named AI configuration profile (inference + agent settings).
 */
export interface AIProfile {
  inference: InferenceConfig;
  agent: AgentConfig;
}

/**
 * Extractor profile configuration for AI-powered extraction.
 */
export interface ExtractorProfileConfig {
  enabled: boolean;
  provider: 'openai' | 'openai-compatible';
  baseUrl: string;
  apiKey?: string;
  model: string;
  temperature: number;
  max_tokens: number;
}

/**
 * AI agent orchestrator configuration.
 *
 * The active profile is resolved as:
 *   1. profiles[activeProfile]   (if both exist)
 *   2. inline inference + agent  (legacy / single-profile mode)
 */
export interface AIConfig {
  /** Currently active profile name. */
  activeProfile?: string;
  /** Named profiles. */
  profiles?: Record<string, AIProfile>;
  inference: InferenceConfig;
  agent: AgentConfig;
  /** Optional extractor profile for AI-powered extraction. */
  extractor?: ExtractorProfileConfig;
  /** Background KV-context warming against a local llama.cpp server. */
  warmup?: WarmupConfig;
  /**
   * PROTO-AI-12 shadow router (log-only). MISSING block = fully OFF: no
   * inference call, no telemetry write. All endpoints are DATA here — the
   * router URL is never hardcoded in code.
   */
  shadowRouter?: ShadowRouterConfig;
  /**
   * W2-6 semantic-pass inference block (P2 ruling: OPTIONAL block, the
   * shadowRouter optional-block precedent). MISSING/absent block = the pass
   * runs on the active profile's inference (resolveAiProfile(ai).inference).
   * Every field is optional and merges OVER the resolved profile: a block
   * that names only `model` swaps the model and keeps the profile's endpoint.
   * Model/host/thinking are DATA here — never literals in code. The /settings
   * UI section for this block is W2-9's; the resolution seam lives in
   * server/src/ingestion/vendor-protocol/SemanticFamilyPass.ts.
   */
  semanticPass?: SemanticPassConfig;
  /**
   * RESOLVE threshold for prompt resolution assurance (default 0.9).
   * Below-threshold compiles pause for user confirmation instead of
   * auto-previewing. Also used as the default per-critical-binding floor.
   */
  assuranceThreshold?: number;
}

/**
 * Background prompt-warming ("compiled context") configuration. Only
 * meaningful when the inference provider is a llama.cpp server.
 */
export interface WarmupConfig {
  /** Enable graph warming and supply the default for chatEnabled. Defaults to false. */
  enabled?: boolean;
  /** Override memory-only next-turn warming for a qualified local chat backend. */
  chatEnabled?: boolean;
  /** Quiet period after a graph mutation before warming fires (default 2000). */
  debounceMs?: number;
  /** Persist warmed contexts via llama.cpp --slot-save-path (default false). */
  slotPersistence?: boolean;
  /** Server slot pinned for persisted warms (default 0). */
  warmSlotId?: number;
  /** Max persisted compiled contexts (default 4). */
  maxLibraryEntries?: number;
  /** Manifest path for persisted contexts (default "var/compiled-contexts.json"). */
  manifestPath?: string;
}

/**
 * PROTO-AI-12 shadow-router configuration (campaign ai-protocol-edit-and-router).
 *
 * The tiny-model router is a LOG-ONLY shadow: it classifies the same turn the
 * big model handles and appends a paired telemetry record. It never drafts
 * payloads, never writes records, and its failure can never alter the
 * user-visible result.
 *
 * Kill-switch semantics: MISSING config = OFF. Every field is optional;
 * `enabled` must be explicitly `true` for anything to fire. Endpoints are
 * DATA (never hardcoded URLs).
 */
export interface ShadowRouterConfig {
  /** Master switch (default false — absent means OFF). */
  enabled?: boolean;
  /** OpenAI-compatible base URL of the tiny-model endpoint (e.g. "http://appliance-2:8900/v1"). */
  baseUrl?: string;
  /** Model name served at that endpoint. */
  model?: string;
  /** Per-classification timeout in ms (default 8_000). */
  timeoutMs?: number;
  /** Append-only JSONL telemetry destination (mirrors the foundry events.jsonl pattern). */
  telemetryPath?: string;
}

/**
 * W2-6 semantic-pass inference block. Every field optional; the block merges
 * OVER the resolved profile (see AIConfig.semanticPass). `thinkingLevels` /
 * `defaultThinkingLevel` reuse the InferenceConfig thinking-level DATA shape
 * (ai/thinkingLevels.ts) — an unknown requested level is refused, never
 * downgraded.
 */
export interface SemanticPassConfig {
  /** OpenAI-compatible base URL override for the semantic pass. */
  baseUrl?: string;
  /** Model name override for the semantic pass. */
  model?: string;
  /** API key override (endpoints that require one). */
  apiKey?: string;
  /** Answer budget for the pass (the knob SEMANTIC_PASS_TRUNCATED names). */
  maxTokens?: number;
  /** Generation temperature override. */
  temperature?: number;
  /** vLLM/Qwen3 enable_thinking override. */
  enableThinking?: boolean;
  /** Named thinking levels for the pass (thinkingLevels.ts shape). */
  thinkingLevels?: Record<string, import('../ai/thinkingLevels.js').ThinkingLevelDefinition>;
  /** Level id applied when a request names none. */
  defaultThinkingLevel?: string;
}

/**
 * Resolve the effective inference + agent config from an AIConfig,
 * respecting activeProfile when profiles are defined.
 */
export function resolveAiProfile(ai: AIConfig): AIProfile {
  const profile = ai.activeProfile ? ai.profiles?.[ai.activeProfile] : undefined;
  if (profile) return profile;
  return { inference: ai.inference, agent: ai.agent };
}

/**
 * LLM inference endpoint configuration.
 */
export interface InferenceConfig {
  /** Provider family used for UI presets / diagnostics */
  provider?: 'openai' | 'openai-compatible';
  /** Base URL for OpenAI-compatible API (e.g. "http://dgx-spark:8000/v1") */
  baseUrl: string;
  /** Model name served by the endpoint */
  model: string;
  /** Optional API key */
  apiKey?: string;
  /** Per-completion timeout in ms (default 120_000) */
  timeoutMs?: number;
  /** Opt in to a live-only feed from the local Qwen endpoint. */
  liveQwenOutput?: boolean;
  /** Connection-only response and validation diagnostics. */
  liveModelOutput?: boolean;
  /** Set false for text-only JSON generation. Strict schemas remain strict. */
  supportsJsonObject?: boolean;
  /** Named reasoning budgets advertised to chat. Zero disables thinking. */
  chatThinkingBudgets?: Record<string, number>;
  /** Max tokens per completion (default 4096) */
  maxTokens?: number;
  /** Temperature for generation (default 0.1) */
  temperature?: number;
  /**
   * When false, disables chain-of-thought / "thinking" output on models that
   * support it (e.g. Qwen3 via vLLM's `chat_template_kwargs.enable_thinking`).
   * Default undefined = leave the model at its server-side default.
   */
  enableThinking?: boolean;
  /**
   * Named "how hard should the model think" presets, offered per extraction in
   * the vendor-PDF review tab. What a level MEANS belongs to the serving stack,
   * so the mapping is DATA here (e.g. `{ off: { enableThinking: false,
   * chat_template_kwargs: { enable_thinking: false } } }` for vLLM + Qwen3, or
   * `{ high: { reasoning_effort: high } }` for an OpenAI-compatible reasoning
   * endpoint). An unknown requested level is refused, never downgraded.
   */
  thinkingLevels?: Record<string, import('../ai/thinkingLevels.js').ThinkingLevelDefinition>;
  /** Level id applied when a request names none (defaults to the first). */
  defaultThinkingLevel?: string;
  /**
   * STREAMING soft timeout: abort only when the server sends NO data for this
   * long (default 300 000ms). Long generations are normal — a big vendor-PDF
   * chunk with thinking on legitimately runs for minutes — so the clock resets
   * on every received chunk rather than capping the whole request.
   */
  streamIdleTimeoutMs?: number;
  /**
   * Optional hard ceiling for one streamed request (undefined = no ceiling).
   */
  streamMaxMs?: number;
}

/**
 * Agent behavior configuration.
 */
/**
 * How an AI draft request flows before/through the LLM.
 *
 * - 'forced-tool' (default): no compiler preflight; a single LLM call with
 *   tool_choice forced to compile_event_graph_draft. Predictable latency,
 *   always ends in a draft payload.
 * - 'preflight-deterministic': run the chatbot-compile pipeline WITHOUT its
 *   LLM-backed passes first (ms-fast when it works); short-circuit on
 *   success, otherwise fall through to the forced-tool LLM call.
 * - 'preflight-llm': legacy flow — full preflight including the LLM-backed
 *   ai_precompile/tag_prompt passes, then an open-ended (tool_choice auto)
 *   agent loop on fallthrough.
 */
export type DraftFlowMode = 'forced-tool' | 'preflight-deterministic' | 'preflight-llm';

export interface AgentConfig {
  /** Max tool-calling round trips (default 15) */
  maxTurns?: number;
  /** Max tool calls per single turn (default 5) */
  maxToolCallsPerTurn?: number;
  /** Raw conversation turns replayed after the system prompt (default 4) */
  historyTurns?: number;
  /** Draft request flow (default 'forced-tool'); see DraftFlowMode. */
  draftFlowMode?: DraftFlowMode;
  /** Optional template for the specialized knowledge extraction job */
  systemPromptPath?: string;
  /**
   * SH-QC-1S R1 — override path for the forced-tool compliance policy DATA
   * (default "config/drafting/forced-tool-compliance.yaml"). The policy is
   * loaded PER call (the drafting-config convention, never process-cached);
   * this seam exists so tests can point at fixture copies and prove the
   * compliance arm is DATA, not a surface literal.
   */
  forcedToolCompliancePolicyPath?: string | URL;
}

/**
 * Server settings.
 */
export interface ServerConfig {
  /** Port to listen on (default: 3001) */
  port: number;
  /** Host to bind to (default: '0.0.0.0') */
  host: string;
  /** Log level (default: 'info') */
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  /** Durable local application data directory (default: '~/.computable-lab') */
  dataDir: string;
  /** Directory for remote-git workspaces (default: '~/.computable-lab/workspaces') */
  workspaceDir: string;
  /** CORS configuration */
  cors: CorsConfig;
  /**
   * Record kinds that can never be updated or deleted through the record API
   * (append-only). Defaults to governance kinds in DEFAULT_CONFIG; an empty or
   * absent list simply leaves those kinds unprotected.
   */
  appendOnlyKinds?: string[];
  /**
   * Record kinds whose ordinary review EDITS (PUT /records/:id) capture a
   * record-revision snapshot of the superseded payload and append a
   * `record_revised` audit event. Mirrors the appendOnlyKinds pattern: a
   * documented DATA knob, evaluated generically by the record handler — no
   * kind-branching in TypeScript. Defaults to the extraction-draft review
   * surface in DEFAULT_CONFIG.
   */
  revisionOnEditKinds?: string[];
  /** Kinds that also preserve the new edit snapshot with its acting author. */
  revisionAfterEditKinds?: string[];
}

/**
 * CORS configuration.
 */
export interface CorsConfig {
  /** Whether CORS is enabled (default: true) */
  enabled: boolean;
  /** Allowed origins (default: ['*']) */
  origins: string[];
}

/**
 * Schema configuration.
 */
export interface SchemaConfig {
  /** Schema source: bundled, or overlay (bundled + repo overrides) */
  source: 'bundled' | 'overlay';
  /** Directory containing bundled schemas (default: './schema') */
  bundledDir: string;
}

/**
 * Repository configuration.
 */
export interface RepositoryConfig {
  /** Unique identifier for this repository */
  id: string;
  /** Whether this is the default repository */
  default?: boolean;
  /** Storage backend for this repository */
  mode: RepositoryStorageMode;
  /** Git settings */
  git: GitConfig;
  /** Namespace configuration for JSON-LD identity */
  namespace: NamespaceConfig;
  /** JSON-LD configuration */
  jsonld: JsonLdConfig;
  /** Sync settings */
  sync: SyncConfig;
  /** Records location settings */
  records: RecordsConfig;
}

export type RepositoryStorageMode = 'embedded-git' | 'remote-git' | 'local-filesystem';

/**
 * Git connection settings.
 */
export interface GitConfig {
  /** Repository URL (HTTPS or SSH). Empty for embedded-git/local-filesystem. */
  url: string;
  /** Branch to use (default: 'main') */
  branch: string;
  /** Authentication settings */
  auth: GitAuthConfig;
}

/**
 * Git authentication settings.
 */
export interface GitAuthConfig {
  /** Authentication type */
  type: 'token' | 'github-app' | 'ssh-key' | 'none';
  /** Personal access token (for type: 'token') */
  token?: string;
  /** GitHub App ID (for type: 'github-app') */
  appId?: string;
  /** GitHub App private key path (for type: 'github-app') */
  privateKeyPath?: string;
  /** GitHub App installation ID (for type: 'github-app') */
  installationId?: string;
  /** SSH key path (for type: 'ssh-key') */
  sshKeyPath?: string;
}

/**
 * Namespace configuration for JSON-LD identity.
 */
export interface NamespaceConfig {
  /** Base URI for record @id derivation */
  baseUri: string;
  /** Prefix for display purposes */
  prefix: string;
}

/**
 * JSON-LD configuration.
 */
export interface JsonLdConfig {
  /** Context source: 'default' uses bundled, 'custom' uses URL */
  context: 'default' | 'custom';
  /** Custom context URL (when context: 'custom') */
  customContextUrl?: string;
}

/**
 * Sync settings for git operations.
 */
export interface SyncConfig {
  /** Sync mode */
  mode: 'pull-on-read' | 'periodic' | 'manual';
  /** Pull interval in seconds (for mode: 'periodic') */
  pullIntervalSeconds?: number;
  /** Whether to automatically commit changes (default: true) */
  autoCommit: boolean;
  /** Whether to automatically push after commit (default: true) */
  autoPush: boolean;
}

/**
 * Records location settings.
 */
export interface RecordsConfig {
  /** Directory within the repository where records are stored */
  directory: string;
}

/**
 * Default configuration values.
 */
export const DEFAULT_CONFIG: AppConfig = {
  server: {
    port: 3001,
    host: '0.0.0.0',
    logLevel: 'info',
    dataDir: '~/.computable-lab',
    workspaceDir: '~/.computable-lab/workspaces',
    cors: {
      enabled: true,
      origins: ['*'],
    },
    // VPDF-3 (OQ-1, Brad 2026-10-20 ruling): re-extraction UPDATES the candidate
    // in place, so the candidate kind leaves the append-only DATA list — the wall
    // changes through this list, never through a kind-branch in TypeScript.
    // Governance kinds (audit-event, signature) stay walled. Extraction remains
    // the SOLE writer of vendor-protocol-candidate records.
    // MATRES-ATTEST §2b: 'attestation' joins the append-only DATA knob — the
    // wall at RecordStoreImpl.ts:273 is already generic (no domain branches).
    // MATRES-RECV §2a: 'material-receiving' joins the SAME data list (a
    // receipt is an immutable attestation; corrections are supersession,
    // never an edit). 'sample-receipt' is deliberately NOT added here:
    // tightening an existing unenforced kind is a scope+audit decision for
    // its own item (its lint sample-receipt-truth-recorded stays untouched).
    appendOnlyKinds: ['run-prediction', 'dataset-definition', 'dataset-export', 'analysis-decision', 'audit-event', 'signature', 'attestation', 'material-receiving', 'conservation-analysis-declaration', 'conservation-interval', 'conservation-region-set', 'sequence-search-snapshot', 'scientific-dependency-review', 'primer-design-candidate', 'primer-design-decision', 'specificity-scope', 'specificity-decision'],
    revisionOnEditKinds: ['extraction-draft', 'study', 'run'],
    revisionAfterEditKinds: ['study', 'run'],
  },
  schemas: {
    source: 'bundled',
    bundledDir: './schema',
  },
  repositories: [],
  transactions: { publicationMode: 'enabled' },
  storageDevices: [],
  execution: {
    mode: 'local',
    adapters: {},
  },
  lab: {
    materialTracking: {
      mode: 'relaxed',
      allowAdHocEventInstances: true,
    },
    policyBundleId: 'POL-SANDBOX',
  },
};

/**
 * Default repository configuration values.
 */
export const DEFAULT_REPO_CONFIG: Omit<RepositoryConfig, 'id' | 'git'> = {
  default: false,
  mode: 'embedded-git',
  namespace: {
    baseUri: 'https://example.org/records/',
    prefix: 'example',
  },
  jsonld: {
    context: 'default',
  },
  sync: {
    mode: 'manual',
    pullIntervalSeconds: 60,
    autoCommit: true,
    autoPush: false,
  },
  records: {
    directory: 'records',
  },
};

/**
 * Workspace status.
 */
export type WorkspaceStatus = 'uninitialized' | 'clean' | 'dirty' | 'syncing' | 'error';

/**
 * Workspace information.
 */
export interface Workspace {
  /** Repository ID */
  repoId: string;
  /** Absolute path to workspace directory */
  path: string;
  /** Last successful sync time */
  lastSync: Date | null;
  /** Current workspace status */
  status: WorkspaceStatus;
  /** Error message if status is 'error' */
  error?: string;
}

/**
 * Sync result.
 */
export interface SyncResult {
  /** Whether sync was successful */
  success: boolean;
  /** Number of commits pulled */
  pulledCommits?: number;
  /** Number of commits pushed */
  pushedCommits?: number;
  /** Error message if failed */
  error?: string;
  /** New workspace status */
  status: WorkspaceStatus;
}

/**
 * Git status information.
 */
export interface GitStatus {
  /** Current branch */
  branch: string;
  /** Commits ahead of remote */
  ahead: number;
  /** Commits behind remote */
  behind: number;
  /** Modified files */
  modified: string[];
  /** Staged files */
  staged: string[];
  /** Untracked files */
  untracked: string[];
  /** Whether workspace is clean */
  isClean: boolean;
}

/**
 * Server metadata (for /meta endpoint).
 */
export interface ServerMeta {
  server: {
    version: string;
    uptime: string;
  };
  repository: {
    id: string;
    url: string;
    branch: string;
    lastSync: string | null;
    status: WorkspaceStatus;
    commitsBehind: number;
    commitsAhead: number;
  } | null;
  namespace: NamespaceConfig | null;
  schemas: {
    source: string;
    bundledVersion: string;
    overlayCount: number;
    effective: Array<{
      id: string;
      version: string;
      source: 'bundled' | 'overlay';
    }>;
  };
  jsonld: {
    context: string;
  };
}
