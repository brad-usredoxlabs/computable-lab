/**
 * Configuration loader for computable-lab server.
 * 
 * Loads config from YAML file with support for:
 * - Environment variable substitution (${VAR_NAME})
 * - Default values
 * - Validation
 */

import { publicationMode } from '../transactions/rollout.js';
import {validateSourceRolloutOverride} from '../retrieval/SourceRollout.js';
import {validateQueryRolloutOverride} from '../graph-query/QueryAdmission.js';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type {
  AppConfig,
  ServerConfig,
  RepositoryConfig,
  GitConfig,
  GitAuthConfig,
  NamespaceConfig,
  AIConfig,
  ExecutionConfig,
  LabConfig,
  IntegrationsConfig,
  OntologyConfig,
  CorpusConfig,
  ExtractorProfileConfig,
} from './types.js';
import { DEFAULT_CONFIG, DEFAULT_REPO_CONFIG } from './types.js';

/**
 * Default extractor profile configuration.
 */
export const DEFAULT_EXTRACTOR_CONFIG: ExtractorProfileConfig = {
  enabled: false,
  provider: 'openai-compatible',
  baseUrl: 'http://appliance-2:8000/v1',
  model: 'Qwen/Qwen3.5-9B-Instruct',
  temperature: 0.0,
  max_tokens: 2048,
};

/**
 * Config loading options.
 */
export interface LoadConfigOptions {
  /** Path to config file (default: process.env.CONFIG_PATH or './config.yaml') */
  configPath?: string;
  /** Whether to validate config (default: true) */
  validate?: boolean;
}

/**
 * Config validation error.
 */
export class ConfigValidationError extends Error {
  constructor(
    message: string,
    public readonly path: string,
    public readonly value: unknown
  ) {
    super(`Config validation error at '${path}': ${message}`);
    this.name = 'ConfigValidationError';
  }
}

/**
 * Environment variable substitution pattern.
 * Matches ${VAR_NAME} and ${VAR_NAME:-default}
 */
const ENV_VAR_PATTERN = /\$\{([A-Z_][A-Z0-9_]*)(?::-([^}]*))?\}/gi;

/**
 * Substitute environment variables in a string.
 * 
 * Supports:
 * - ${VAR_NAME} - Replace with env var value
 * - ${VAR_NAME:-default} - Replace with env var or default
 */
function substituteEnvVars(value: string): string {
  return value.replace(ENV_VAR_PATTERN, (_match, varName, defaultValue) => {
    const envValue = process.env[varName];
    if (envValue !== undefined) {
      return envValue;
    }
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    // Return empty string if no value and no default
    console.warn(`Environment variable ${varName} is not set and has no default`);
    return '';
  });
}

/**
 * Recursively substitute environment variables in an object.
 */
function substituteEnvVarsRecursive(obj: unknown): unknown {
  if (typeof obj === 'string') {
    return substituteEnvVars(obj);
  }
  if (Array.isArray(obj)) {
    return obj.map(substituteEnvVarsRecursive);
  }
  if (obj !== null && typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      result[key] = substituteEnvVarsRecursive(value);
    }
    return result;
  }
  return obj;
}

/**
 * Union two arrays DEFAULT-first with dedup preserving first occurrence
 * (CFG-UNION-1, Brad ruling (b)): an explicit config array may never silently
 * drop DEFAULT_CONFIG entries. Order: target (default) entries in their order,
 * then source (config) entries not already seen, in their order.
 */
function unionArrays<T>(target: readonly T[], source: readonly T[]): T[] {
  const seen = new Set<T>();
  const result: T[] = [];
  for (const item of [...target, ...source]) {
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

/**
 * Deep merge two objects (source overrides target).
 * CFG-UNION-1 (Brad ruling (b)): array-valued keys UNION with dedup instead
 * of replacing — a partial config array can never silently drop DEFAULT
 * entries (e.g. server.appendOnlyKinds dropping the append-only wall kinds).
 */
function deepMerge<T extends object>(target: T, source: Partial<T>): T {
  const result = { ...target };
  
  for (const key of Object.keys(source) as (keyof T)[]) {
    const sourceValue = source[key];
    const targetValue = target[key];
    
    if (
      sourceValue !== undefined &&
      sourceValue !== null &&
      typeof sourceValue === 'object' &&
      !Array.isArray(sourceValue) &&
      targetValue !== undefined &&
      targetValue !== null &&
      typeof targetValue === 'object' &&
      !Array.isArray(targetValue)
    ) {
      result[key] = deepMerge(targetValue, sourceValue as Partial<typeof targetValue>);
    } else if (Array.isArray(sourceValue) && Array.isArray(targetValue)) {
      result[key] = unionArrays(
        targetValue as readonly unknown[],
        sourceValue as readonly unknown[]
      ) as T[keyof T];
    } else if (sourceValue !== undefined) {
      result[key] = sourceValue as T[keyof T];
    }
  }
  
  return result;
}

/**
 * Validate server configuration.
 */
function validateServerConfig(config: unknown, path = 'server'): asserts config is ServerConfig {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', path, config);
  }
  
  const c = config as Record<string, unknown>;
  try { validateQueryRolloutOverride(c.graphQueries??{}); }
  catch { throw new ConfigValidationError('must satisfy the installed query rollout schema', 'graphQueries', c.graphQueries); }
  
  if (c.port !== undefined && (typeof c.port !== 'number' || c.port < 1 || c.port > 65535)) {
    throw new ConfigValidationError('port must be a number between 1 and 65535', `${path}.port`, c.port);
  }
  
  if (c.host !== undefined && typeof c.host !== 'string') {
    throw new ConfigValidationError('host must be a string', `${path}.host`, c.host);
  }

  if (c.dataDir !== undefined && typeof c.dataDir !== 'string') {
    throw new ConfigValidationError('dataDir must be a string', `${path}.dataDir`, c.dataDir);
  }

  if (c.workspaceDir !== undefined && typeof c.workspaceDir !== 'string') {
    throw new ConfigValidationError('workspaceDir must be a string', `${path}.workspaceDir`, c.workspaceDir);
  }
  
  if (c.logLevel !== undefined && !['debug', 'info', 'warn', 'error'].includes(c.logLevel as string)) {
    throw new ConfigValidationError('logLevel must be one of: debug, info, warn, error', `${path}.logLevel`, c.logLevel);
  }
}

/**
 * Validate git auth configuration.
 */
function validateGitAuthConfig(config: unknown, path: string): asserts config is GitAuthConfig {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', path, config);
  }
  
  const c = config as Record<string, unknown>;
  
  if (!['token', 'github-app', 'ssh-key', 'none'].includes(c.type as string)) {
    throw new ConfigValidationError('type must be one of: token, github-app, ssh-key, none', `${path}.type`, c.type);
  }
  
  if (c.type === 'token' && (!c.token || typeof c.token !== 'string')) {
    throw new ConfigValidationError('token is required when type is "token"', `${path}.token`, c.token);
  }
}

/**
 * Validate git configuration.
 */
function validateGitConfig(config: unknown, path: string): asserts config is GitConfig {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', path, config);
  }
  
  const c = config as Record<string, unknown>;
  
  if (c.url !== undefined && typeof c.url !== 'string') {
    throw new ConfigValidationError('url must be a string', `${path}.url`, c.url);
  }
  
  if (c.auth) {
    validateGitAuthConfig(c.auth, `${path}.auth`);
  }
}

/**
 * Validate namespace configuration.
 */
function validateNamespaceConfig(config: unknown, path: string): asserts config is NamespaceConfig {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', path, config);
  }
  
  const c = config as Record<string, unknown>;
  
  if (!c.baseUri || typeof c.baseUri !== 'string') {
    throw new ConfigValidationError('baseUri is required', `${path}.baseUri`, c.baseUri);
  }
  
  if (!c.prefix || typeof c.prefix !== 'string') {
    throw new ConfigValidationError('prefix is required', `${path}.prefix`, c.prefix);
  }
}

/**
 * Validate repository configuration.
 */
function validateRepositoryConfig(config: unknown, path: string): asserts config is RepositoryConfig {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', path, config);
  }
  
  const c = config as Record<string, unknown>;
  
  if (!c.id || typeof c.id !== 'string') {
    throw new ConfigValidationError('id is required', `${path}.id`, c.id);
  }
  
  if (c.mode !== undefined && !['embedded-git', 'remote-git', 'local-filesystem'].includes(c.mode as string)) {
    throw new ConfigValidationError('mode must be one of: embedded-git, remote-git, local-filesystem', `${path}.mode`, c.mode);
  }

  if (c.git) {
    validateGitConfig(c.git, `${path}.git`);
  }
  
  if (c.namespace) {
    validateNamespaceConfig(c.namespace, `${path}.namespace`);
  }
}

/**
 * Validate an inference configuration block (top-level ai.inference or a
 * named profile's inference). Thinking-level fields are validated here so
 * settings saved from the UI or hand-edited config.yaml fail fast on garbage.
 */
function validateInferenceConfig(inference: unknown, path: string): asserts inference is Record<string, unknown> {
  if (!inference || typeof inference !== 'object') {
    throw new ConfigValidationError('inference is required', path, inference);
  }

  const i = inference as Record<string, unknown>;

  if (!i.baseUrl || typeof i.baseUrl !== 'string') {
    throw new ConfigValidationError('baseUrl is required', `${path}.baseUrl`, i.baseUrl);
  }
  if (!i.model || typeof i.model !== 'string') {
    throw new ConfigValidationError('model is required', `${path}.model`, i.model);
  }

  if (
    i.provider !== undefined &&
    i.provider !== 'openai' &&
    i.provider !== 'openai-compatible'
  ) {
    throw new ConfigValidationError(
      'provider must be one of: openai, openai-compatible',
      `${path}.provider`,
      i.provider,
    );
  }

  if (i.chatThinkingBudgets !== undefined) {
    const levels = i.chatThinkingBudgets;
    if (!levels || typeof levels !== 'object' || Array.isArray(levels) ||
        Object.entries(levels).some(([name, value]) => !/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(name)
          || !Number.isSafeInteger(value) || value < 0)) {
      throw new ConfigValidationError('Expected named chat budgets in whole tokens', `${path}.chatThinkingBudgets`, levels);
    }
  }
  for (const key of ['liveModelOutput','supportsJsonObject']) {
    if (i[key] !== undefined && typeof i[key] !== 'boolean')
      throw new ConfigValidationError(key + ' must be a boolean', path + '.' + key, i[key]);
  }
  if (i.liveQwenOutput !== undefined && typeof i.liveQwenOutput !== 'boolean') {
    throw new ConfigValidationError('liveQwenOutput must be a boolean', `${path}.liveQwenOutput`, i.liveQwenOutput);
  }
  if (i.enableThinking !== undefined && typeof i.enableThinking !== 'boolean') {
    throw new ConfigValidationError(
      'enableThinking must be a boolean',
      `${path}.enableThinking`,
      i.enableThinking,
    );
  }
  if (i.defaultThinkingLevel !== undefined && typeof i.defaultThinkingLevel !== 'string') {
    throw new ConfigValidationError(
      'defaultThinkingLevel must be a string',
      `${path}.defaultThinkingLevel`,
      i.defaultThinkingLevel,
    );
  }
  if (i.thinkingLevels !== undefined) {
    const levels = i.thinkingLevels as Record<string, unknown>;
    if (!levels || typeof levels !== 'object' || Array.isArray(levels)) {
      throw new ConfigValidationError(
        'thinkingLevels must be an object',
        `${path}.thinkingLevels`,
        i.thinkingLevels,
      );
    }
    for (const [levelId, definition] of Object.entries(levels)) {
      if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
        throw new ConfigValidationError(
          `thinkingLevels.${levelId} must be an object`,
          `${path}.thinkingLevels.${levelId}`,
          definition,
        );
      }
    }
  }
}

/**
 * Validate AI configuration.
 */
function validateAIConfig(config: unknown, path = 'ai'): asserts config is AIConfig {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', path, config);
  }

  const c = config as Record<string, unknown>;
  const inference = c.inference as Record<string, unknown> | undefined;

  validateInferenceConfig(inference, `${path}.inference`);

  // Validate extractor profile if present
  const extractor = c.extractor as Record<string, unknown> | undefined;
  if (extractor !== undefined) {
    if (!extractor || typeof extractor !== 'object') {
      throw new ConfigValidationError('extractor must be an object', `${path}.extractor`, extractor);
    }
    const e = extractor as Record<string, unknown>;
    if (e.enabled !== undefined && typeof e.enabled !== 'boolean') {
      throw new ConfigValidationError('extractor.enabled must be a boolean', `${path}.extractor.enabled`, e.enabled);
    }
    if (
      e.provider !== undefined &&
      e.provider !== 'openai' &&
      e.provider !== 'openai-compatible'
    ) {
      throw new ConfigValidationError(
        'extractor.provider must be one of: openai, openai-compatible',
        `${path}.extractor.provider`,
        e.provider,
      );
    }
    if (e.baseUrl !== undefined && typeof e.baseUrl !== 'string') {
      throw new ConfigValidationError('extractor.baseUrl must be a string', `${path}.extractor.baseUrl`, e.baseUrl);
    }
    if (e.apiKey !== undefined && typeof e.apiKey !== 'string') {
      throw new ConfigValidationError('extractor.apiKey must be a string', `${path}.extractor.apiKey`, e.apiKey);
    }
    if (e.model !== undefined && typeof e.model !== 'string') {
      throw new ConfigValidationError('extractor.model must be a string', `${path}.extractor.model`, e.model);
    }
    if (e.temperature !== undefined && typeof e.temperature !== 'number') {
      throw new ConfigValidationError('extractor.temperature must be a number', `${path}.extractor.temperature`, e.temperature);
    }
    if (e.max_tokens !== undefined && typeof e.max_tokens !== 'number') {
      throw new ConfigValidationError('extractor.max_tokens must be a number', `${path}.extractor.max_tokens`, e.max_tokens);
    }
  }

  // Validate warmup block if present
  const warmup = c.warmup as Record<string, unknown> | undefined;
  if (warmup !== undefined) {
    if (!warmup || typeof warmup !== 'object') {
      throw new ConfigValidationError('warmup must be an object', `${path}.warmup`, warmup);
    }
    const w = warmup as Record<string, unknown>;
    for (const key of ['enabled', 'chatEnabled', 'slotPersistence'] as const) {
      if (w[key] !== undefined && typeof w[key] !== 'boolean') {
        throw new ConfigValidationError(`warmup.${key} must be a boolean`, `${path}.warmup.${key}`, w[key]);
      }
    }
    for (const key of ['debounceMs', 'warmSlotId', 'maxLibraryEntries'] as const) {
      if (w[key] !== undefined && typeof w[key] !== 'number') {
        throw new ConfigValidationError(`warmup.${key} must be a number`, `${path}.warmup.${key}`, w[key]);
      }
    }
    if (w.manifestPath !== undefined && typeof w.manifestPath !== 'string') {
      throw new ConfigValidationError('warmup.manifestPath must be a string', `${path}.warmup.manifestPath`, w.manifestPath);
    }
  }

  // Validate shadow-router block if present (PROTO-AI-12). MISSING = OFF;
  // nothing here may default to ON.
  const shadowRouter = c.shadowRouter as Record<string, unknown> | undefined;
  if (shadowRouter !== undefined) {
    if (!shadowRouter || typeof shadowRouter !== 'object') {
      throw new ConfigValidationError('shadowRouter must be an object', `${path}.shadowRouter`, shadowRouter);
    }
    const s = shadowRouter as Record<string, unknown>;
    if (s.enabled !== undefined && typeof s.enabled !== 'boolean') {
      throw new ConfigValidationError('shadowRouter.enabled must be a boolean', `${path}.shadowRouter.enabled`, s.enabled);
    }
    for (const key of ['baseUrl', 'model', 'telemetryPath'] as const) {
      if (s[key] !== undefined && typeof s[key] !== 'string') {
        throw new ConfigValidationError(`shadowRouter.${key} must be a string`, `${path}.shadowRouter.${key}`, s[key]);
      }
    }
    if (s.timeoutMs !== undefined && typeof s.timeoutMs !== 'number') {
      throw new ConfigValidationError('shadowRouter.timeoutMs must be a number', `${path}.shadowRouter.timeoutMs`, s.timeoutMs);
    }
  }

  // Validate semantic-pass block if present (W2-6 P2). MISSING = the pass
  // falls back to the active profile's inference; nothing here may default ON.
  const semanticPass = c.semanticPass as Record<string, unknown> | undefined;
  if (semanticPass !== undefined) {
    if (!semanticPass || typeof semanticPass !== 'object') {
      throw new ConfigValidationError('semanticPass must be an object', `${path}.semanticPass`, semanticPass);
    }
    const sp = semanticPass as Record<string, unknown>;
    for (const key of ['baseUrl', 'model', 'apiKey', 'defaultThinkingLevel'] as const) {
      if (sp[key] !== undefined && typeof sp[key] !== 'string') {
        throw new ConfigValidationError(`semanticPass.${key} must be a string`, `${path}.semanticPass.${key}`, sp[key]);
      }
    }
    for (const key of ['maxTokens', 'temperature'] as const) {
      if (sp[key] !== undefined && typeof sp[key] !== 'number') {
        throw new ConfigValidationError(`semanticPass.${key} must be a number`, `${path}.semanticPass.${key}`, sp[key]);
      }
    }
    if (sp.enableThinking !== undefined && typeof sp.enableThinking !== 'boolean') {
      throw new ConfigValidationError('semanticPass.enableThinking must be a boolean', `${path}.semanticPass.enableThinking`, sp.enableThinking);
    }
    if (sp.thinkingLevels !== undefined) {
      const levels = sp.thinkingLevels as Record<string, unknown>;
      if (!levels || typeof levels !== 'object' || Array.isArray(levels)) {
        throw new ConfigValidationError('semanticPass.thinkingLevels must be an object', `${path}.semanticPass.thinkingLevels`, sp.thinkingLevels);
      }
      for (const [levelId, definition] of Object.entries(levels)) {
        if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
          throw new ConfigValidationError(`semanticPass.thinkingLevels.${levelId} must be an object`, `${path}.semanticPass.thinkingLevels.${levelId}`, definition);
        }
      }
    }
  }

  // Normalize: agent block is optional in config.yaml but the type contract
  // (AIConfig.agent, AIProfile.agent) requires it to exist. Default to {}
  // here so every downstream consumer can read ai.agent.* without guarding.
  if (c.agent === undefined || c.agent === null) {
    c.agent = {};
  }
  const agent = c.agent as Record<string, unknown>;
  if (
    agent.draftFlowMode !== undefined &&
    agent.draftFlowMode !== 'forced-tool' &&
    agent.draftFlowMode !== 'preflight-deterministic' &&
    agent.draftFlowMode !== 'preflight-llm'
  ) {
    throw new ConfigValidationError(
      'agent.draftFlowMode must be one of: forced-tool, preflight-deterministic, preflight-llm',
      `${path}.agent.draftFlowMode`,
      agent.draftFlowMode,
    );
  }
  if (c.profiles && typeof c.profiles === 'object' && !Array.isArray(c.profiles)) {
    for (const [profileName, profile] of Object.entries(c.profiles as Record<string, unknown>)) {
      if (profile && typeof profile === 'object') {
        const p = profile as Record<string, unknown>;
        if (p.agent === undefined || p.agent === null) {
          p.agent = {};
        }
        // Profiles are created and edited through the settings UI; validate
        // their inference blocks with the same rules as the top-level block.
        if (p.inference !== undefined) {
          validateInferenceConfig(p.inference, `${path}.profiles.${profileName}.inference`);
        }
      }
    }
  }
}

function validateExecutionConfig(config: unknown, path = 'execution'): asserts config is ExecutionConfig {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', path, config);
  }
  const c = config as Record<string, unknown>;
  if (c.mode !== undefined && c.mode !== 'local' && c.mode !== 'remote' && c.mode !== 'hybrid') {
    throw new ConfigValidationError('mode must be one of: local, remote, hybrid', `${path}.mode`, c.mode);
  }
  if (c.adapters !== undefined) {
    if (!c.adapters || typeof c.adapters !== 'object' || Array.isArray(c.adapters)) {
      throw new ConfigValidationError('adapters must be an object map', `${path}.adapters`, c.adapters);
    }
    for (const [adapterId, value] of Object.entries(c.adapters as Record<string, unknown>)) {
      if (value !== 'local' && value !== 'remote') {
        throw new ConfigValidationError('adapter mode must be local or remote', `${path}.adapters.${adapterId}`, value);
      }
    }
  }
}

function validateLabConfig(config: unknown, path = 'lab'): asserts config is LabConfig {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', path, config);
  }
  const c = config as Record<string, unknown>;
  const materialTracking = c.materialTracking;
  if (!materialTracking || typeof materialTracking !== 'object' || Array.isArray(materialTracking)) {
    throw new ConfigValidationError('materialTracking must be an object', `${path}.materialTracking`, materialTracking);
  }
  const mt = materialTracking as Record<string, unknown>;
  if (mt.mode !== undefined && mt.mode !== 'relaxed' && mt.mode !== 'tracked') {
    throw new ConfigValidationError('mode must be one of: relaxed, tracked', `${path}.materialTracking.mode`, mt.mode);
  }
  if (mt.allowAdHocEventInstances !== undefined && typeof mt.allowAdHocEventInstances !== 'boolean') {
    throw new ConfigValidationError(
      'allowAdHocEventInstances must be a boolean',
      `${path}.materialTracking.allowAdHocEventInstances`,
      mt.allowAdHocEventInstances,
    );
  }
}

function validateCorpusConfig(config: unknown, path = 'corpus'): asserts config is CorpusConfig {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new ConfigValidationError('must be an object', path, config);
  }
  const c = config as Record<string, unknown>;
  if (c.enabled !== undefined && typeof c.enabled !== 'boolean') {
    throw new ConfigValidationError('enabled must be a boolean', `${path}.enabled`, c.enabled);
  }
  if (c.serviceBaseUrl !== undefined && typeof c.serviceBaseUrl !== 'string') {
    throw new ConfigValidationError('serviceBaseUrl must be a string', `${path}.serviceBaseUrl`, c.serviceBaseUrl);
  }
}

function validateIntegrationsConfig(config: unknown, path = 'integrations'): asserts config is IntegrationsConfig {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new ConfigValidationError('must be an object', path, config);
  }

  const c = config as Record<string, unknown>;
  for (const provider of ['serpapi', 'semanticScholar', 'openalex']) {
    const entry = c[provider];
    if (entry === undefined) continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        Object.keys(entry).some(key => key !== 'apiKey')) {
      throw new ConfigValidationError('Expected an API key setting', path + '.' + provider, undefined);
    }
    const key = (entry as Record<string, unknown>).apiKey;
    if (key !== undefined && (typeof key !== 'string' || key.length > 2048 ||
        /\s|^https?:\/\/|\$\{/i.test(key))) {
      throw new ConfigValidationError('Enter a key without spaces or URLs', path + '.' + provider + '.apiKey', undefined);
    }
  }
  const exa = c.exa;
  if (exa === undefined) return;

  if (!exa || typeof exa !== 'object' || Array.isArray(exa)) {
    throw new ConfigValidationError('exa must be an object', `${path}.exa`, exa);
  }

  const e = exa as Record<string, unknown>;
  if (e.enabled !== undefined && typeof e.enabled !== 'boolean') {
    throw new ConfigValidationError('enabled must be a boolean', `${path}.exa.enabled`, e.enabled);
  }
  if (e.apiKey !== undefined && typeof e.apiKey !== 'string') {
    throw new ConfigValidationError('apiKey must be a string', `${path}.exa.apiKey`, e.apiKey);
  }
  if (e.baseUrl !== undefined && typeof e.baseUrl !== 'string') {
    throw new ConfigValidationError('baseUrl must be a string', `${path}.exa.baseUrl`, e.baseUrl);
  }
  if (
    e.defaultSearchType !== undefined &&
    e.defaultSearchType !== 'auto' &&
    e.defaultSearchType !== 'fast' &&
    e.defaultSearchType !== 'instant' &&
    e.defaultSearchType !== 'deep' &&
    e.defaultSearchType !== 'deep-reasoning'
  ) {
    throw new ConfigValidationError(
      'defaultSearchType must be one of: auto, fast, instant, deep, deep-reasoning',
      `${path}.exa.defaultSearchType`,
      e.defaultSearchType,
    );
  }
  if (
    e.defaultContentMode !== undefined &&
    e.defaultContentMode !== 'highlights' &&
    e.defaultContentMode !== 'text' &&
    e.defaultContentMode !== 'summary'
  ) {
    throw new ConfigValidationError(
      'defaultContentMode must be one of: highlights, text, summary',
      `${path}.exa.defaultContentMode`,
      e.defaultContentMode,
    );
  }
  if (
    e.defaultMaxCharacters !== undefined &&
    (typeof e.defaultMaxCharacters !== 'number' || !Number.isFinite(e.defaultMaxCharacters) || e.defaultMaxCharacters < 1)
  ) {
    throw new ConfigValidationError(
      'defaultMaxCharacters must be a positive number',
      `${path}.exa.defaultMaxCharacters`,
      e.defaultMaxCharacters,
    );
  }
  if (e.userLocation !== undefined && typeof e.userLocation !== 'string') {
    throw new ConfigValidationError('userLocation must be a string', `${path}.exa.userLocation`, e.userLocation);
  }
  if (
    e.timeoutMs !== undefined &&
    (typeof e.timeoutMs !== 'number' || !Number.isFinite(e.timeoutMs) || e.timeoutMs < 1)
  ) {
    throw new ConfigValidationError('timeoutMs must be a positive number', `${path}.exa.timeoutMs`, e.timeoutMs);
  }
}

function validateOntologyConfig(config: unknown, path = 'ontology'): asserts config is OntologyConfig {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new ConfigValidationError('must be an object', path, config);
  }
  const c = config as Record<string, unknown>;
  if (c.serviceUrl !== undefined && typeof c.serviceUrl !== 'string') {
    throw new ConfigValidationError('serviceUrl must be a string', `${path}.serviceUrl`, c.serviceUrl);
  }
  if (c.localOntologies !== undefined) {
    if (!Array.isArray(c.localOntologies) || c.localOntologies.some((o) => typeof o !== 'string')) {
      throw new ConfigValidationError('localOntologies must be an array of strings', `${path}.localOntologies`, c.localOntologies);
    }
  }
  if (
    c.timeoutMs !== undefined &&
    (typeof c.timeoutMs !== 'number' || !Number.isFinite(c.timeoutMs) || c.timeoutMs < 1)
  ) {
    throw new ConfigValidationError('timeoutMs must be a positive number', `${path}.timeoutMs`, c.timeoutMs);
  }
}

/**
 * Validate storage device configuration.
 */
function validateStorageDevices(config: unknown, path: string): asserts config is Array<{ id: string; kind: string }> {
  if (!config || typeof config !== 'object' || !Array.isArray(config)) {
    throw new ConfigValidationError('must be an array', path, config);
  }
  const ids = new Set<string>();
  config.forEach((device, index) => {
    const d = device as Record<string, unknown>;
    if (!d || typeof d !== 'object' || Array.isArray(d)) {
      throw new ConfigValidationError('each device must be an object', `${path}[${index}]`, device);
    }
    if (!d.id || typeof d.id !== 'string') {
      throw new ConfigValidationError('id is required', `${path}[${index}].id`, d.id);
    }
    if (ids.has(d.id)) {
      throw new ConfigValidationError(`duplicate storage device id: ${d.id}`, `${path}[${index}].id`, d.id);
    }
    ids.add(d.id as string);
    if (!d.label || typeof d.label !== 'string') {
      throw new ConfigValidationError('label is required', `${path}[${index}].label`, d.label);
    }
    if (d.kind !== 's3' && d.kind !== 'local-mount') {
      throw new ConfigValidationError('kind must be one of: s3, local-mount', `${path}[${index}].kind`, d.kind);
    }
    if (d.kind === 'local-mount' && (!d.mountPath || typeof d.mountPath !== 'string')) {
      throw new ConfigValidationError('mountPath is required for local-mount devices', `${path}[${index}].mountPath`, d.mountPath);
    }
    if (d.kind === 's3' && (!d.bucket || typeof d.bucket !== 'string')) {
      throw new ConfigValidationError('bucket is required for s3 devices', `${path}[${index}].bucket`, d.bucket);
    }
  });
  const defaults = config.filter((d) => (d as Record<string, unknown>).default);
  if (defaults.length > 1) {
    throw new ConfigValidationError('only one storage device can be marked as default', `${path}.default`, null);
  }
}

/**
 * Validate the entire configuration.
 */
export function validateConfig(config: unknown): asserts config is Partial<AppConfig> {
  if (!config || typeof config !== 'object') {
    throw new ConfigValidationError('must be an object', '', config);
  }
  
  const c = config as Record<string, unknown>;
  
  if (c.server) {
    validateServerConfig(c.server);
  }
  
  if (c.repositories) {
    if (!Array.isArray(c.repositories)) {
      throw new ConfigValidationError('must be an array', 'repositories', c.repositories);
    }
    
    c.repositories.forEach((repo, index) => {
      validateRepositoryConfig(repo, `repositories[${index}]`);
    });
    
    // Check for duplicate IDs
    const ids = (c.repositories as RepositoryConfig[]).map(r => r.id);
    const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (duplicates.length > 0) {
      throw new ConfigValidationError(`duplicate repository IDs: ${duplicates.join(', ')}`, 'repositories', null);
    }
    
    // Check for multiple defaults
    const defaults = (c.repositories as RepositoryConfig[]).filter(r => r.default);
    if (defaults.length > 1) {
      throw new ConfigValidationError('only one repository can be marked as default', 'repositories', null);
    }
  }

  if (c.ai !== undefined) {
    validateAIConfig(c.ai, 'ai');
  }

  if (c.execution !== undefined) {
    validateExecutionConfig(c.execution, 'execution');
  }

  if (c.lab !== undefined) {
    validateLabConfig(c.lab, 'lab');
  }

  if (c.storageDevices !== undefined) {
    validateStorageDevices(c.storageDevices, 'storageDevices');
  }

  if (c.integrations !== undefined) {
    validateIntegrationsConfig(c.integrations, 'integrations');
  }

  if (c.ontology !== undefined) {
    validateOntologyConfig(c.ontology, 'ontology');
  }

  if (c.corpus !== undefined) {
    validateCorpusConfig(c.corpus, 'corpus');
  }
}

/**
 * Apply defaults to a repository config.
 */
function applyRepoDefaults(repo: Partial<RepositoryConfig>): RepositoryConfig {
  const result = deepMerge(DEFAULT_REPO_CONFIG as RepositoryConfig, repo as RepositoryConfig);

  if (!result.git) {
    result.git = { url: '', branch: 'main', auth: { type: 'none' } };
  }

  if (result.git.url === undefined) {
    result.git.url = '';
  }
  
  // Ensure git.branch has default
  if (!result.git.branch) {
    result.git.branch = 'main';
  }
  
  // Ensure git.auth has default
  if (!result.git.auth) {
    result.git.auth = { type: 'none' };
  }

  if (!repo.mode) {
    result.mode = result.git.url.trim() ? 'remote-git' : 'embedded-git';
  }
  
  return result;
}

/**
 * Load configuration from a YAML file.
 * 
 * @param options - Loading options
 * @returns Loaded and validated configuration
 */
export async function loadConfig(options: LoadConfigOptions = {}): Promise<AppConfig> {
  const configPath = options.configPath 
    ?? process.env.CONFIG_PATH 
    ?? './config.yaml';
  
  const absolutePath = resolve(configPath);
  
  // If config file doesn't exist, return defaults
  if (!existsSync(absolutePath)) {
    console.warn(`Config file not found at ${absolutePath}, using defaults`);
    return { ...DEFAULT_CONFIG };
  }
  
  // Read and parse YAML
  const content = await readFile(absolutePath, 'utf-8');
  let parsed: unknown;
  
  try {
    parsed = parseYaml(content);
  } catch (err) {
    throw new Error(`Failed to parse config file: ${err instanceof Error ? err.message : String(err)}`);
  }
  
  // Substitute environment variables
  const substituted = substituteEnvVarsRecursive(parsed);
  
  // Validate if requested
  if (options.validate !== false) {
    validateConfig(substituted);
  }
  
  // Validate admission even when optional config validation is disabled.
  const mode = publicationMode((substituted as Partial<AppConfig>)?.transactions);
  validateSourceRolloutOverride((substituted as Partial<AppConfig>)?.provenanceRetrieval??{});
  validateQueryRolloutOverride((substituted as Partial<AppConfig>)?.graphQueries??{});

  // Merge with defaults
  const partialConfig = substituted as Partial<AppConfig>;
  const config: AppConfig = {
    transactions: { publicationMode: mode },
    ...(partialConfig.provenanceRetrieval?{provenanceRetrieval:partialConfig.provenanceRetrieval}:{}),
    ...(partialConfig.graphQueries?{graphQueries:partialConfig.graphQueries}:{}),
    server: deepMerge(DEFAULT_CONFIG.server, partialConfig.server ?? {}),
    schemas: deepMerge(DEFAULT_CONFIG.schemas, partialConfig.schemas ?? {}),
    repositories: (partialConfig.repositories ?? []).map(applyRepoDefaults),
    storageDevices: partialConfig.storageDevices ?? [],
    execution: deepMerge(DEFAULT_CONFIG.execution ?? { mode: 'local', adapters: {} }, partialConfig.execution ?? {}),
    lab: deepMerge(DEFAULT_CONFIG.lab ?? { materialTracking: { mode: 'relaxed', allowAdHocEventInstances: true } }, partialConfig.lab ?? {}),
  };

  // Pass through AI config if present
  if (partialConfig.ai !== undefined) {
    // Apply extractor defaults if ai section exists
    if (partialConfig.ai.extractor === undefined || partialConfig.ai.extractor === null) {
      partialConfig.ai.extractor = DEFAULT_EXTRACTOR_CONFIG;
    } else {
      // Merge user-provided extractor config with defaults
      partialConfig.ai.extractor = deepMerge(
        DEFAULT_EXTRACTOR_CONFIG,
        partialConfig.ai.extractor as Partial<ExtractorProfileConfig>
      );
    }
    config.ai = partialConfig.ai;
  }

  if (partialConfig.integrations !== undefined) {
    config.integrations = partialConfig.integrations;
  }

  if (partialConfig.ontology !== undefined) {
    config.ontology = partialConfig.ontology;
  }

  if (partialConfig.corpus !== undefined) {
    config.corpus = partialConfig.corpus;
  }

  if (partialConfig.analysis !== undefined) {
    config.analysis = partialConfig.analysis;
  }

  return config;
}

/**
 * Get the default repository from config.
 * 
 * @param config - Application config
 * @returns Default repository config or first repository
 */
export function getDefaultRepository(config: AppConfig): RepositoryConfig | null {
  if (config.repositories.length === 0) {
    return null;
  }
  
  const defaultRepo = config.repositories.find(r => r.default);
  if (defaultRepo !== undefined) {
    return defaultRepo;
  }
  const firstRepo = config.repositories[0];
  return firstRepo !== undefined ? firstRepo : null;
}

/**
 * Get a repository by ID.
 * 
 * @param config - Application config
 * @param id - Repository ID
 * @returns Repository config or null
 */
export function getRepositoryById(config: AppConfig, id: string): RepositoryConfig | null {
  const repo = config.repositories.find(r => r.id === id);
  if (repo === undefined) {
    return null;
  }
  return repo;
}

/**
 * Create a configuration for local development (no external git).
 * 
 * This creates a config that uses LocalRepoAdapter instead of GitRepoAdapter.
 */
export function createLocalDevConfig(basePath: string): AppConfig {
  return {
    ...DEFAULT_CONFIG,
    server: {
      ...DEFAULT_CONFIG.server,
      workspaceDir: basePath,
    },
    repositories: [{
      id: 'local',
      default: true,
      mode: 'local-filesystem',
      git: {
        url: '', // Empty URL signals local mode
        branch: 'main',
        auth: { type: 'none' },
      },
      namespace: {
        baseUri: 'http://localhost:3001/records/',
        prefix: 'local',
      },
      jsonld: { context: 'default' },
      sync: {
        mode: 'manual',
        autoCommit: false,
        autoPush: false,
      },
      records: { directory: 'records' },
    }],
  };
}

/**
 * Create the default durable local repository config.
 */
export function createEmbeddedDefaultRepositoryConfig(recordsDir = 'records'): RepositoryConfig {
  return applyRepoDefaults({
    id: 'main',
    default: true,
    mode: 'embedded-git',
    git: {
      url: '',
      branch: 'main',
      auth: { type: 'none' },
    },
    namespace: {
      baseUri: 'http://localhost:3001/records/',
      prefix: 'local',
    },
    sync: {
      mode: 'manual',
      autoCommit: true,
      autoPush: false,
    },
    records: { directory: recordsDir },
  });
}
