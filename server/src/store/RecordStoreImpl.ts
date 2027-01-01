import { controlled, type Boundary } from '../integrity/Boundary.js';
import { containsProvisionalId, designReadOnly, restricted } from '../security/ProvisionalBoundary.js';
import { frozenKnowledgeRecord } from '../security/knowledgeDependencies.js';
import type { RecordOperation } from '../transactions/recordOperation.js';
import { RecordTransactions } from './RecordTransactions.js';
import type { TransactionRequest, TransactionResult } from '../transactions/contract.js';
import type { RecordTransactionOutcome } from './transactionTypes.js';
/**
 * RecordStoreImpl — Implementation of RecordStore.
 * 
 * This class orchestrates:
 * - YAML parsing/serialization (via RecordParser)
 * - Schema validation (via AjvValidator)
 * - Lint validation (via LintEngine)
 * - File operations (via RepoAdapter)
 * 
 * It has NO schema-specific logic. All domain rules live in specs.
 */

import { controlledContent, withRecordLock } from '../revisions/RecordRevisionService.js';
import { defaultContentLockedStates } from '../lifecycle/contentLockDefault.js';
import type { ValidationResult, LintResult } from '../types/common.js';
import type { RecordEnvelope, RecordMeta } from '../types/RecordEnvelope.js';
import type { RepoAdapter } from '../repo/types.js';
import type { AjvValidator } from '../validation/AjvValidator.js';
import type { LintEngine } from '../lint/LintEngine.js';
import type {
  RecordStore,
  RecordStoreConfig,
  RecordStoreWriteHook,
  StoreResult,
  RecordFilter,
  CreateRecordOptions,
  UpdateRecordOptions,
  DeleteRecordOptions,
  GetRecordOptions,
  SeedPromotion,
} from './types.js';
import {
  detectLifecycleBypass,
  type BypassLifecycleReader,
  type BypassAuditAppender,
} from '../lifecycle/BypassAudit.js';
import {
  parseRecord,
  serializeRecord,
} from './RecordParser.js';
import {
  generatePath,
  isNestedKind,
  parseRecordPath,
} from '../repo/PathConvention.js';
import {
  loadCascadePolicy,
  findReferrers,
  resolveDeleteAction,
  type CascadePolicy,
} from './referenceCascade.js';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Default configuration.
 */
const DEFAULT_CONFIG: Required<Omit<RecordStoreConfig, 'writeHook'>> = {
  baseDir: 'records',
  author: 'record-store',
  email: 'store@computable-lab.com',
  seedDir: '',
  catalogDefaults: [],
  appendOnlyKinds: [],
  // Explicit absent-config content-lock default (L1-RECORD-LOCK-GUARD-1):
  // the shared engine-backed resolver over the declared lifecycle YAML.
  // Named here — and re-asserted in the constructor — so the field is never
  // `undefined` at runtime (no `undefined?.has()` accident; bait 14).
  contentLockedStates: defaultContentLockedStates,
  // Absent path => empty policy (default-refuse, fail-closed).
  cascadePolicyPath: '',
};

/**
 * RecordStoreImpl — Full implementation of RecordStore.
 */
type ResolvedConfig = Required<Omit<RecordStoreConfig, 'writeHook'>> &
  Pick<RecordStoreConfig, 'writeHook'>;

/** Late-bound collaborators for the lifecycle-bypass audit detector. */
export interface LifecycleBypassAuditCollaborator {
  engine: BypassLifecycleReader;
  audit: BypassAuditAppender;
}

export class RecordStoreImpl implements RecordStore {
  private config: ResolvedConfig;
  /** Cascade policy loaded from YAML (L2-RECORD-DELETE-DEPENDENTS-1). */
  private readonly cascadePolicy: CascadePolicy;
  /**
   * Content-lock policy resolver (AM-2/AM-10). Always set in the
   * constructor — the absent-config default is the EXPLICIT shared
   * defaultContentLockedStates (declared lifecycle DATA), never `undefined`,
   * so no consumer can hit an `undefined?.has()` accident (bait 14).
   */
  private readonly contentLockedStates: (lifecycleId: string) => ReadonlySet<string> | undefined;
  private readonly repo: RepoAdapter;
  private readonly transactions?: RecordTransactions;
  private transactionalAudit = false;
  private seedSnapshotReader?: (path: string) => string;
  private readSeedText(path: string): string {
    return this.seedSnapshotReader ? this.seedSnapshotReader(path) : readFileSync(path, 'utf8');
  }
  transactionStatus() { return this.transactions?.status() ?? { publicationMode: this.repo.publicationMode?.() ?? 'enabled', capabilities: this.repo.transactionCapabilities?.() ?? null, process: null }; }
  serviceIdentity() { return this.transactions?.serviceIdentity() ?? 'service:filesystem'; }
  operationActor() { return this.transactions?.actor(); }
  withActor<T>(actor:string,work:()=>Promise<T>):Promise<T> { return this.transactions ? this.transactions.withActor(actor,work) : work(); }
  serviceTransaction<T>(request:TransactionRequest,work:(store:RecordStore)=>Promise<T>) {
    if(!this.transactions)throw new Error('Service transactions require Git.');
    return this.transactions.serviceRun(request,work);
  }
  preparingRecords() { return this.transactions?.isPreparing() ?? false; }
  preparationDecision<T>(work:()=>Promise<T>):Promise<T> { if(!this.transactions)throw new Error('Record preparation requires Git.');return this.transactions.prepareDecision(work); }
  findTransaction(request:TransactionRequest) {
    if (!this.transactions) throw new Error('Transaction lookup requires a Git repository.');
    return this.transactions.find(request);
  }
  prepareRecords<T>(prepare:(store:RecordStore)=>Promise<T>) {
    if (!this.transactions) throw new Error('Prepared record decisions require a Git repository.');
    return this.transactions.prepare(prepare);
  }
  stageProvisionalScope(scopeHash:string, content:string, verify:()=>void) {
    if (!this.transactions || designReadOnly.getStore()) throw new Error('Provisional staging unavailable.');
    return this.transactions.stageProvisionalScope(scopeHash,content,verify);
  }
  stageTransactionValue(request:TransactionRequest,value:unknown) {
    if (!this.transactions) throw new Error('Transaction results require a Git repository.');
    return this.transactions.stageValue(request,value);
  }
  transactionValue(request:TransactionRequest,receipt:import('../transactions/contract.js').PublishedTransactionReceipt) {
    if (!this.transactions) throw new Error('Transaction results require a Git repository.');
    return this.transactions.value(request,receipt);
  }
  activeTransaction() { return this.transactions?.activeRequest(); }
  transactionRepository() { return this.transactions?.repository(); }
  hasTransactionWrites() { return this.transactions?.hasWrites() ?? false; }
  readonly transactionRequest?: (operation: RecordOperation) => Promise<TransactionRequest>;
  readonly withCommittedSnapshot?: <T>(read: (store: RecordStore) => Promise<T>) => Promise<T>;

  private readonly validator: AjvValidator;
  private readonly lintEngine: LintEngine;
  private useGuard?: (record: RecordEnvelope, prior?:RecordEnvelope) => Promise<void>;
  setUseGuard(guard: (record: RecordEnvelope, prior?:RecordEnvelope) => Promise<void>) {
    if(this.useGuard) throw Error('Use guard already installed');
    this.useGuard=guard;
  }
  private deferPublication?: RecordTransactions['deferPublication'];
  private boundary?: Boundary;
  setBoundary(boundary: Boundary) {
    if (this.boundary) throw Error('Publication boundary already configured');
    this.boundary = boundary;
  }
  private lifecycleBypassAudit?: LifecycleBypassAuditCollaborator;
  
  // Cache: recordId -> { path, sha }
  private readonly pathCache: Map<string, { path: string; sha: string }> = new Map();
  private readonly seedPathCache: Map<string, string> = new Map();
  
  constructor(
    repo: RepoAdapter,
    validator: AjvValidator,
    lintEngine: LintEngine,
    config: RecordStoreConfig = {}
  ) {
    this.repo = repo;
    this.validator = validator;
    this.lintEngine = lintEngine;
    this.config = { ...DEFAULT_CONFIG, ...config };
    // Explicit absent-config default: the shared engine-backed resolver over
    // the declared lifecycle YAML (AM-2 — the store never re-invents a set;
    // AM-10 — production injects the server's own loaded engine instead).
    // `config.contentLockedStates` is optional in the type, so this line is
    // what makes the field non-undefined at runtime.
    this.contentLockedStates = config.contentLockedStates ?? defaultContentLockedStates;
    // L2-RECORD-DELETE-DEPENDENTS-1: load cascade policy from YAML
    this.cascadePolicy = config.cascadePolicyPath
      ? loadCascadePolicy(config.cascadePolicyPath)
      : new Map();
    if (repo.transactionCapabilities?.().atomicPublication) {
      this.transactions = new RecordTransactions(repo, {
        serviceActor: 'service:' + this.config.author,
        hook: () => this.config.writeHook,
        deleteError: record => this.appendOnlyWallError(record.payload as Record<string, unknown>)?.error,
        create: (repository, hooks, staging, seedReader) => {
          // The overlay has no publication capability. Reusing the original
          // store preserves domain checks without recursively opening a unit.
          const scoped = new RecordStoreImpl(repository, this.validator, this.lintEngine, { ...this.config, writeHook: hooks });
          if (this.boundary) scoped.setBoundary(this.boundary);
          if (this.useGuard) scoped.setUseGuard(this.useGuard);
          if (staging) scoped.deferPublication = this.transactions!.deferPublication.bind(this.transactions);
          scoped.transactionalAudit = staging;
          if (seedReader) scoped.seedSnapshotReader = seedReader;
          if (this.lifecycleBypassAudit) scoped.lifecycleBypassAudit = this.lifecycleBypassAudit;
          return scoped;
        },
      });
      this.transactionRequest = operation => this.transactions!.request(operation);
      this.withCommittedSnapshot = read => this.transactions!.committed(read);
    }

  }

  async transaction<T>(request:TransactionRequest,work:(store:RecordStore)=>Promise<T>):Promise<RecordTransactionOutcome<T>>{
    if(!this.transactions)return {status:'not-committed',error:{code:'unsupported',message:'This store has no transactional publisher; serial fallback is prohibited.'},recovery:'correct-input'};
    return this.transactions.run(request,work);
  }
  async recoverTransaction(request:TransactionRequest):Promise<TransactionResult>{
    if(!this.transactions)return {status:'not-committed',error:{code:'unsupported',message:'Transactions are unavailable.'},recovery:'correct-input'};
    return this.transactions.recover(request);
  }
  async replayPendingIndexes():Promise<number>{if(!this.transactions)throw new Error('Transactions are unavailable.');return this.transactions.replayPendingIndexes();}

  /**
   * Attach (or detach with `null`) a write-side hook. Lets the server wire
   * up dependent indexers (e.g. the JSON-LD index) after the store has been
   * constructed — necessary because the projector depends on UI specs that
   * are loaded after the store.
   */
  setWriteHook(hook: RecordStoreWriteHook | null): void {
    if (hook) this.config.writeHook = hook;
    else delete this.config.writeHook;
  }

  /**
   * Attach (or detach with `null`) the lifecycle-bypass audit collaborator.
   * Lazily bound like setWriteHook: the lifecycle engine and audit service
   * are constructed after the store in server.ts. When wired, a successful
   * update() that flips the lifecycle state of a managed record WITHOUT the
   * viaLifecycleApi marker self-reports a lifecycle_state_bypass audit event.
   */
  setLifecycleBypassAudit(collab: LifecycleBypassAuditCollaborator | null): void {
    if (collab) this.lifecycleBypassAudit = collab;
    else delete this.lifecycleBypassAudit;
  }


  /**
   * Find the file path for a record by ID.
   * Searches the records directory for a matching file.
   */
  private async findRecordPath(recordId: string): Promise<{ path: string; sha: string } | null> {
    // Check cache first
    const cached = this.pathCache.get(recordId);
    if (cached) {
      // Verify file still exists
      const exists = await this.repo.fileExists(cached.path);
      if (exists) {
        return cached;
      }
      this.pathCache.delete(recordId);
    }
    
    // Search for the file
    const files = await this.repo.listFiles({
      directory: this.config.baseDir,
      pattern: '*.yaml',
      recursive: true,
    });
    
    for (const filePath of files) {
      const parsed = parseRecordPath(filePath);
      if (parsed?.recordId === recordId) {
        const file = await this.repo.getFile(filePath);
        if (file) {
          const entry = { path: filePath, sha: file.sha };
          this.pathCache.set(recordId, entry);
          return entry;
        }
      }
    }

    // Filename-convention miss: records whose filenames lack the
    // `{recordId}__{slug}` shape (hand-authored or imported files) are
    // invisible to the path scan above but perfectly parseable — list() and
    // the library index read content and DO see them, which made get-by-id
    // disagree with search about which records exist. Fall back to content
    // identity so every path agrees; the path cache makes repeats cheap.
    for (const filePath of files) {
      if (parseRecordPath(filePath)) continue; // covered by the scan above
      const file = await this.repo.getFile(filePath);
      if (!file) continue;
      const result = parseRecord(file.content, filePath);
      if (result.success && result.envelope?.recordId === recordId) {
        const entry = { path: filePath, sha: file.sha };
        this.pathCache.set(recordId, entry);
        return entry;
      }
    }

    return null;
  }

  private findSeedRecordPath(recordId: string): string | null {
    if (!this.config.seedDir) return null;
    const cached = this.seedPathCache.get(recordId);
    if (cached) {
      try {
        if (statSync(cached).isFile()) return cached;
      } catch {
        this.seedPathCache.delete(recordId);
      }
    }

    const stack = [this.config.seedDir];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      let entries: string[];
      try {
        entries = readdirSync(dir);
      } catch {
        continue;
      }

      for (const name of entries) {
        const fullPath = join(dir, name);
        let isDirectory = false;
        let isFile = false;
        try {
          const stat = statSync(fullPath);
          isDirectory = stat.isDirectory();
          isFile = stat.isFile();
        } catch {
          continue;
        }
        if (isDirectory) {
          stack.push(fullPath);
          continue;
        }
        if (!isFile || (!name.endsWith('.yaml') && !name.endsWith('.yml'))) continue;
        try {
          const parsed = parseRecord(this.readSeedText(fullPath), fullPath);
          if (parsed.success && parsed.envelope?.recordId === recordId) {
            this.seedPathCache.set(recordId, fullPath);
            return fullPath;
          }
        } catch {
          // Skip malformed seed files.
        }
      }
    }
    return null;
  }

  /**
   * Adapter fingerprint convention (EmbeddedGitRepoAdapter.ts:39,
   * GitRepoAdapter.ts:199, LocalRepoAdapter.ts:28): sha256 hex, first 40
   * chars. Reused EXACTLY for the seed content fingerprint — no second hash
   * format.
   */
  private static contentFingerprint(content: string): string {
    return createHash('sha256').update(content).digest('hex').slice(0, 40);
  }

  /**
   * Merge hierarchical refs from `payload.links` and top-level studyId/
   * experimentId/runId into the single links object PathConvention expects
   * (shared by createUnlocked and the seed promotion path so both land at
   * the same `{recordId}__{slug}.yaml` convention).
   */
  private linksFromPayload(payload: Record<string, unknown>):
    | { studyId?: string; experimentId?: string; runId?: string }
    | undefined {
    const nestedLinks = (payload.links ?? {}) as {
      studyId?: string;
      experimentId?: string;
      runId?: string;
    };
    const mergedLinks: {
      studyId?: string;
      experimentId?: string;
      runId?: string;
    } = {
      ...nestedLinks,
      ...(typeof payload.studyId === 'string'
        ? { studyId: payload.studyId }
        : {}),
      ...(typeof payload.experimentId === 'string'
        ? { experimentId: payload.experimentId }
        : {}),
      ...(typeof payload.runId === 'string' ? { runId: payload.runId } : {}),
    };
    return Object.keys(mergedLinks).length > 0 ? mergedLinks : undefined;
  }

  /**
   * The append-only wall (governance triple + config-injected kinds, §3.2).
   * Shared verbatim between the working-copy path and the seed-candidate
   * path so a seed payload hits the IDENTICAL wall before promotion.
   * Generic evaluation — no domain kinds.
   */
  private appendOnlyWallError(storedPayload: Record<string, unknown> | undefined): StoreResult | null {
    if (frozenKnowledgeRecord(storedPayload) || ['record-revision', 'signature', 'audit-event', 'analysis-decision', ...(this.config.appendOnlyKinds ?? [])].includes(String(storedPayload?.kind))) {
      return { success: false, error: 'APPEND_ONLY: immutable records cannot be updated' };
    }
    return null;
  }

  /**
   * The content lock (lifecycleId + declared contentLocked state + changed
   * controlled content). Shared verbatim between the working-copy path and
   * the seed-candidate path. L1-RECORD-LOCK-GUARD-1: the locked-state test
   * reads the DECLARED lifecycle data (contentLockedStates resolver, AM-2)
   * instead of a hardcoded state list — the ONE policy channel. The
   * resolver returns `undefined` for a lifecycle its engine has not loaded:
   * EXPLICIT fail-open (no declared policy, unchanged pass-through — bait
   * 14), never a second hardcoded set.
   */
  private contentLockError(storedPayload: Record<string, unknown> | undefined, incomingPayload: unknown): StoreResult | null {
    const lifecycleId = storedPayload?.lifecycleId;
    if (!lifecycleId || typeof lifecycleId !== 'string') return null;
    const lockedStates = this.contentLockedStates(lifecycleId);
    if (lockedStates === undefined) return null; // explicit fail-open: not loaded by the resolver
    if (!lockedStates.has(String(storedPayload.state))) return null;
    if (controlledContent(storedPayload) !== controlledContent(incomingPayload)) {
      return { success: false, error: 'CONTROLLED_RECORD_LOCKED: create a new draft before editing controlled content' };
    }
    return null;
  }

  /**
   * QMS7-2: read a seed candidate for the promotion path. Returns the seed
   * file's content and its adapter-convention fingerprint, or null when no
   * seed file resolves the id. READ-ONLY: the seed file is only ever read
   * here — no code path may open records/seed/** for writing.
   */
  private readSeedCandidate(recordId: string): { path: string; content: string; fingerprint: string } | null {
    const seedPath = this.findSeedRecordPath(recordId);
    if (!seedPath) return null;
    try {
      const content = this.readSeedText(seedPath);
      return { path: seedPath, content, fingerprint: RecordStoreImpl.contentFingerprint(content) };
    } catch {
      return null;
    }
  }

  private getSeedRecord(recordId: string): RecordEnvelope | null {
    const seedPath = this.findSeedRecordPath(recordId);
    if (!seedPath) return null;
    try {
      const parsed = parseRecord(this.readSeedText(seedPath), seedPath);
      if (!parsed.success || !parsed.envelope || this.boundary?.protected(parsed.envelope,seedPath)) return null;
      return {
        ...parsed.envelope,
        meta: {
          ...parsed.envelope.meta,
          path: seedPath,
          commitSha: 'seed',
        },
      };
    } catch {
      return null;
    }
  }
  
  /**
   * Get a record by ID.
   */
  async get(recordId: string): Promise<RecordEnvelope | null> {
    if (this.transactions) {
      const scoped = this.transactions.current();
      return scoped ? scoped.get(recordId) : this.transactions.committed(store => store.get(recordId));
    }

    const entry = await this.findRecordPath(recordId);
    if (!entry) {
      const seed = this.getSeedRecord(recordId);
      if (seed) return seed;
      return structuredClone(this.config.catalogDefaults.find(entry => entry.recordId === recordId) ?? null);
    }

    const file = await this.repo.getFile(entry.path);
    if (!file) {
      return null;
    }

    const result = parseRecord(file.content, entry.path);
    if (!result.success || !result.envelope) {
      return null;
    }

    if (result.envelope.recordId !== recordId || this.boundary?.allows(result.envelope,entry.path,file.content) === false) return null;
    // Add meta info
    return {
      ...result.envelope,
      meta: {
        ...result.envelope.meta,
        path: entry.path,
        commitSha: file.sha,
        contentSha: file.sha,
        ...(file.gitCommit ? { gitCommit: file.gitCommit } : {}),
      },
    };
  }

  async getByPath(path: string): Promise<RecordEnvelope | null> {
    if (this.transactions) {
      const scoped = this.transactions.current();
      return scoped ? scoped.getByPath(path) : this.transactions.committed(store => store.getByPath(path));
    }

    const file = await this.repo.getFile(path);
    if (!file) {
      return null;
    }

    const result = parseRecord(file.content, path);
    if (!result.success || !result.envelope) {
      return null;
    }

    if (this.boundary?.allows(result.envelope,path,file.content) === false) return null;
    // Prime the path cache so a subsequent get() by recordId is also fast.
    this.pathCache.set(result.envelope.recordId, { path, sha: file.sha });

    return {
      ...result.envelope,
      meta: {
        ...result.envelope.meta,
        path,
        commitSha: file.sha,
        contentSha: file.sha,
        ...(file.gitCommit ? { gitCommit: file.gitCommit } : {}),
      },
    };
  }
  
  /**
   * Get a record with validation/lint results.
   */
  async getWithValidation(options: GetRecordOptions): Promise<StoreResult> {
    if (this.transactions) {
      const scoped = this.transactions.current();
      return scoped ? scoped.getWithValidation(options) : this.transactions.committed(store => store.getWithValidation(options));
    }

    const envelope = await this.get(options.recordId);
    
    if (!envelope) {
      return {
        success: false,
        error: `Record not found: ${options.recordId}`,
      };
    }
    
    const result: StoreResult = {
      success: true,
      envelope,
    };
    
    if (options.validate) {
      result.validation = await this.validate(envelope);
    }
    
    if (options.lint) {
      result.lint = await this.lint(envelope);
    }
    
    return result;
  }
  
  /**
   * Read seed record envelopes from a local directory.
   * Only returns records whose recordId is NOT already in `existing`.
   */
  private listSeedRecords(dir: string, existing: Set<string>): RecordEnvelope[] {
    const results: RecordEnvelope[] = [];
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return results; // directory doesn't exist for this kind
    }
    for (const name of entries) {
      if (!name.endsWith('.yaml') && !name.endsWith('.yml')) continue;
      try {
        const fullPath = join(dir, name);
        const content = this.readSeedText(fullPath);
        const parsed = parseRecord(content, fullPath);
        if (!parsed.success || !parsed.envelope) continue;
        if (existing.has(parsed.envelope.recordId) || this.boundary?.protected(parsed.envelope,fullPath)) continue;
        results.push({
          ...parsed.envelope,
          meta: {
            ...parsed.envelope.meta,
            path: fullPath,
            commitSha: 'seed',
          },
        });
      } catch {
        // skip malformed seed files
      }
    }
    return results;
  }

  /**
   * List records.
   */
  async list(filter?: RecordFilter): Promise<RecordEnvelope[]> {
    if (this.transactions) {
      const scoped = this.transactions.current();
      return scoped ? scoped.list(filter) : this.transactions.committed(store => store.list(filter));
    }
    // Determine search directory. Most kinds live flat under `records/{kind}/`
    // and can be scanned non-recursively. Nested kinds (artifacts, event-graphs)
    // are stored inside parent record directories, so they need a recursive
    // sweep from the base dir and a post-filter on envelope.kind.
    const nested = filter?.kind ? isNestedKind(filter.kind) : false;
    const searchDir = filter?.kind && !nested
      ? `${this.config.baseDir}/${filter.kind}`
      : this.config.baseDir;

    const files = await this.repo.listFiles({
      directory: searchDir,
      pattern: '*.yaml',
      recursive: !filter?.kind || nested,
    });

    const envelopes: RecordEnvelope[] = [];

    for (const filePath of files) {
      // Apply prefix filter if specified
      if (filter?.idPrefix) {
        const parsed = parseRecordPath(filePath);
        if (!parsed?.recordId.startsWith(filter.idPrefix)) {
          continue;
        }
      }

      const file = await this.repo.getFile(filePath);
      if (!file) continue;

      const result = parseRecord(file.content, filePath);
      if (!result.success || !result.envelope) continue;

      if (this.boundary?.allows(result.envelope,filePath,file.content) === false) continue;
      // For nested kinds the directory walk yields everything under baseDir,
      // so we have to filter by the payload's own kind (carried on
      // envelope.meta.kind by RecordParser). parseRecordPath can't tell us
      // this — the parent directory name (e.g. "artifacts") isn't the
      // record kind ("artifact").
      if (nested && result.envelope.meta?.kind !== filter?.kind) {
        continue;
      }

      // Apply schema filter if specified
      if (filter?.schemaId && result.envelope.schemaId !== filter.schemaId) {
        continue;
      }

      envelopes.push({
        ...result.envelope,
        meta: {
          ...result.envelope.meta,
          path: filePath,
          commitSha: file.sha,
        contentSha: file.sha,
        ...(file.gitCommit ? { gitCommit: file.gitCommit } : {}),
        },
      });

      // Apply offset
      if (filter?.offset && envelopes.length <= filter.offset) {
        envelopes.shift();
        continue;
      }

      // Apply limit
      if (filter?.limit && envelopes.length >= filter.limit) {
        break;
      }
    }

    // Merge built-in seed records that don't exist in the connected repo.
    if (this.config.seedDir && filter?.kind) {
      const seedKindDir = join(this.config.seedDir, filter.kind);
      const existing = new Set(envelopes.map((e) => e.recordId));
      const seedEnvelopes = this.listSeedRecords(seedKindDir, existing);
      for (const env of seedEnvelopes) {
        if (filter.idPrefix && !env.recordId.startsWith(filter.idPrefix)) continue;
        if (filter.schemaId && env.schemaId !== filter.schemaId) continue;
        envelopes.push(env);
      }
    }

    if (filter?.kind && this.config.catalogDefaults.length) {
      const existing = new Set(envelopes.map(e => e.recordId));
      for (const entry of this.config.catalogDefaults) {
        if (entry.meta?.kind !== filter.kind || existing.has(entry.recordId)) continue;
        if (filter.idPrefix && !entry.recordId.startsWith(filter.idPrefix)) continue;
        if (filter.schemaId && entry.schemaId !== filter.schemaId) continue;
        envelopes.push(structuredClone(entry));
      }
    }
    return envelopes;
  }
  
  /**
   * Create a new record.
   */
  async getVerifiedCommit(recordId: string, expectedSha?: string, ancestorCommit?: string): Promise<string | undefined> {
    if (this.transactions) {
      if (ancestorCommit) return this.transactions.verifyVersion(recordId, expectedSha, ancestorCommit);
      const read = (store: RecordStore) => store.getVerifiedCommit?.(recordId, expectedSha) ?? Promise.resolve(undefined);
      const scoped = this.transactions.current();
      return scoped ? read(scoped) : this.transactions.committed(read);
    }

    const entry = await this.findRecordPath(recordId);
    if (!entry || !expectedSha) return undefined;
    if ((await this.repo.getFile(entry.path))?.sha !== expectedSha) return undefined;
    const commit = await this.repo.getVerifiedCommit?.(entry.path);
    return (await this.repo.getFile(entry.path))?.sha === expectedSha ? commit : undefined;
  }

  async create(options: CreateRecordOptions): Promise<StoreResult> {
    if (containsProvisionalId(options.envelope.payload)) return { success: false, error: 'Unresolved provisional dependency' };
    if (designReadOnly.getStore() || restricted(options.envelope)) return { success: false, error: 'Provisional writes are disabled' };
    if (this.transactions) {
      const scoped = this.transactions.current();
      return scoped ? scoped.create(options) : this.transactions.standalone('create', options);
    }

    return withRecordLock(this, `write:${options.envelope.recordId}`, () => this.createUnlocked(options));
  }

  private async createUnlocked(options: CreateRecordOptions): Promise<StoreResult> {
    const { envelope, message, skipValidation, skipLint } = options;
    
    // Check if record already exists
    const existing = await this.findRecordPath(envelope.recordId);
    if (existing) {
      return {
        success: false,
        error: `Record already exists: ${envelope.recordId}`,
      };
    }
    
    // Validate if not skipped
    let validation: ValidationResult | undefined;
    if (!skipValidation) {
      validation = await this.validate(envelope);
      if (!validation.valid) {
        return {
          success: false,
          validation,
          error: 'Validation failed',
        };
      }
    }
    
    // Lint if not skipped
    let lint: LintResult | undefined;
    if (!skipLint) {
      lint = await this.lint(envelope);
      if (!lint.valid) {
        return {
          success: false,
          lint,
          error: 'Lint failed with errors',
        };
      }
    }
    
    // Extract kind from payload
    const payload = envelope.payload as Record<string, unknown>;
    const kind = payload.kind as string || envelope.meta?.kind || 'unknown';
    const title = payload.title as string || payload.name as string || '';
    
    // Extract links from payload. Records carry hierarchical refs either
    // nested under `payload.links` or at the top level (e.g. experiment
    // schemas put `studyId` at the top; artifact does the same). Merge both
    // shapes so PathConvention sees a single `links` object regardless of
    // schema style.
    const links = this.linksFromPayload(payload);
    
    // Generate path
    const path = generatePath({
      recordId: envelope.recordId,
      kind,
      slug: title,
      baseDir: this.config.baseDir,
      ...(links !== undefined ? { links } : {}),
    });
    
    // Serialize to YAML
    const content = serializeRecord(envelope);
    
    // Create file
    const commitMessage = message || `Create ${envelope.recordId}`;
    if (!this.boundary && controlled(envelope)) return {success:false,error:'QMS_INTEGRITY: publication boundary required'};
    try { await this.useGuard?.(envelope); }
    catch (e) { return {success:false,error:'QMS_INTEGRITY: '+(e instanceof Error ? e.message : 'Source verification failed')}; }
    const writeFile = async () => this.repo.createFile({
      path,
      content,
      message: commitMessage,
      author: controlled(envelope) ? 'CL Controlled Publisher' : this.config.author,
      email: controlled(envelope) ? 'publisher@computable-lab.invalid' : this.config.email,
    });
    const result = this.boundary
      ? await this.boundary.persist(envelope, path, content, undefined, commitMessage, !!(skipValidation || skipLint), writeFile, this.deferPublication)
      : await writeFile();

    if (!result.success) {
      return {
        success: false,
        error: result.error || 'Failed to create file',
      };
    }
    
    // Update cache
    if (result.commit) {
      this.pathCache.set(envelope.recordId, { path, sha: result.commit.sha });
    }
    
    // Build meta without undefined values
    const newMeta: RecordMeta = {
      ...envelope.meta,
      path,
      ...(await this.repo.getFile(path).then(file => file ? { commitSha: file.sha, contentSha: file.sha, ...(file.gitCommit ? { gitCommit: file.gitCommit } : {}) } : {})),
    };

    const finalEnvelope = { ...envelope, meta: newMeta };
    await this.fireUpsertHook(finalEnvelope);

    return {
      success: true,
      envelope: finalEnvelope,
      ...(validation !== undefined ? { validation } : {}),
      ...(lint !== undefined ? { lint } : {}),
      ...(result.commit !== undefined ? {
        commit: {
          sha: result.commit.sha,
          message: result.commit.message,
          timestamp: result.commit.timestamp,
        },
      } : {}),
    };
  }

  /**
   * Fire the upsert hook, swallowing errors so a misbehaving indexer cannot
   * fail an otherwise successful write. The hook is logged on error so we
   * can spot indexer drift; the write itself remains authoritative.
   */
  private async fireUpsertHook(envelope: RecordEnvelope): Promise<void> {
    const hook = this.config.writeHook;
    if (!hook) return;
    try {
      await hook.onUpsert(envelope);
    } catch (err) {
      console.warn(
        `RecordStore writeHook.onUpsert failed for ${envelope.recordId}:`,
        err,
      );
    }
  }

  private async fireDeleteHook(recordId: string): Promise<void> {
    const hook = this.config.writeHook;
    if (!hook) return;
    try {
      await hook.onDelete(recordId);
    } catch (err) {
      console.warn(
        `RecordStore writeHook.onDelete failed for ${recordId}:`,
        err,
      );
    }
  }

  /**
   * Update an existing record.
   */
  async update(options: UpdateRecordOptions): Promise<StoreResult> {
    if (containsProvisionalId(options.envelope.payload)) return { success: false, error: 'Unresolved provisional dependency' };
    if (designReadOnly.getStore() || restricted(options.envelope)) return { success: false, error: 'Provisional writes are disabled' };
    if (this.transactions) {
      const scoped = this.transactions.current();
      return scoped ? scoped.update(options) : this.transactions.standalone('update', options);
    }

    return withRecordLock(this, `write:${options.envelope.recordId}`, () => this.updateUnlocked(options));
  }

  private async updateUnlocked(options: UpdateRecordOptions): Promise<StoreResult> {
    const { envelope, expectedSha, message, skipValidation, skipLint } = options;
    
    // Find existing record in the working data dir.
    const existing = await this.findRecordPath(envelope.recordId);

    // QMS7-2 copy-on-write: when the working scan misses, consult the seed
    // dir. The read paths (get()'s seed fallback, list()'s seed merge) DO
    // resolve seed records — the write path must agree about which records
    // exist. A seed hit is a CANDIDATE promotion: the SAME walls run against
    // the seed payload before anything durable, and only a fully authorized,
    // valid write copies the seed content into the data dir. The seed file
    // is only ever read.
    let target:
      | { mode: 'working'; path: string; content: string; sha: string }
      | { mode: 'seed'; path: string; content: string; fingerprint: string };
    if (existing) {
      const file = await this.repo.getFile(existing.path);
      if (!file) {
        return {
          success: false,
          error: `File not found: ${existing.path}`,
        };
      }
      target = { mode: 'working', path: existing.path, content: file.content, sha: file.sha };
    } else {
      const candidate = this.readSeedCandidate(envelope.recordId);
      if (!candidate) {
        return {
          success: false,
          error: `Record not found: ${envelope.recordId}`,
        };
      }
      target = { mode: 'seed', ...candidate };
    }
    
    const source = parseRecord(target.content,target.path).envelope;
    if (!source || this.boundary?.allows(source,target.path,target.content) === false || source.recordId !== envelope.recordId || (!this.boundary && (controlled(source) || controlled(envelope)))) {
      return {success:false,error:'QMS_INTEGRITY: invalid source or missing boundary'};
    }
    const storedPayload = source.payload as Record<string, unknown> | undefined;
    // Governance triple hardcoded here + config-injected kinds (§3.2): the
    // SAME list the record API walls read, so an API-bypassing service hits
    // the identical store-level wall. Generic evaluation, no domain kinds.
    // QMS7-2: evaluated against the seed payload too, BEFORE any promotion.
    const appendOnly = this.appendOnlyWallError(storedPayload);
    if (appendOnly) return appendOnly;

    const contentLock = this.contentLockError(storedPayload, envelope.payload);
    if (contentLock) return contentLock;

    // Snapshot the previous payload for the lifecycle-bypass detector
    // (only parsed when the detector is wired — otherwise zero cost).
    let previousPayload: unknown;
    if (this.lifecycleBypassAudit) {
      const prev = parseRecord(target.content, target.path);
      if (prev.success) previousPayload = prev.envelope?.payload;
    }
    
    // Check expected SHA if provided. For a seed candidate the stored
    // fingerprint is the seed content's fingerprint, and the seed read path
    // stamps commitSha 'seed' (getSeedRecord sets no contentSha), so the
    // literal 'seed' token the handler echoes counts as matching (OQ3).
    const storedSha = target.mode === 'working' ? target.sha : target.fingerprint;
    const sha = expectedSha || storedSha;
    if (expectedSha && expectedSha !== storedSha && !(target.mode === 'seed' && expectedSha === 'seed')) {
      return {
        success: false,
        error: `SHA mismatch: expected ${expectedSha}, got ${storedSha}`,
      };
    }
    
    // Validate if not skipped
    let validation: ValidationResult | undefined;
    if (!skipValidation) {
      validation = await this.validate(envelope);
      if (!validation.valid) {
        return {
          success: false,
          validation,
          error: 'Validation failed',
        };
      }
    }
    
    // Lint if not skipped
    let lint: LintResult | undefined;
    if (!skipLint) {
      lint = await this.lint(envelope);
      if (!lint.valid) {
        return {
          success: false,
          lint,
          error: 'Lint failed with errors',
        };
      }
    }
    
    // L1-RECORD-LOCK-GUARD-1 (AM-3/AM-11): STORE-level no-op short-circuit.
    // Placed AFTER every typed rejection above (append-only, content lock,
    // expectedSha, validation, lint) and IMMEDIATELY before serializeRecord:
    // an earlier placement would silently turn a typed rejection into a 200
    // (AM-11 ordering pins: APPEND_ONLY / SHA mismatch / validation / lint
    // must all still win).
    //
    // Predicate (AM-3): state equality AND controlled-content equality.
    // controlledContent() strips state, so a content-only predicate would
    // match every lifecycle transition (approved->effective, ...) and
    // freeze the state machine — state equality is mandatory: a transition
    // changes state and therefore bypasses the short-circuit and still
    // writes. What is caught is exactly the no-edit save (the handler's
    // unconditional updatedAt stamp makes the envelope look new while the
    // controlled content is byte-equal): returning the STORED envelope with
    // the stored sha means no file rewrite, no meta.contentSha drift, and
    // the handler's new updatedAt stamp does not leak into the response.
    //
    // Working copies only (AM-3, seed branch): for a seed candidate the
    // no-op does NOT fire — a seed PUT is a CANDIDATE PROMOTION and its
    // behavior (promotion + 'seed_record_promoted' audit) is unchanged;
    // only an already-durable working copy can be a no-op.
    //
    // No rejection token is added: the result is a plain success carrying
    // the stored envelope, with no commit / promotion / validation / lint
    // (nothing new happened, so nothing new is reported).
    if (target.mode === 'working'
      && storedPayload !== undefined
      && envelope.payload !== undefined
      && String(storedPayload.state) === String((envelope.payload as Record<string, unknown>).state)
      && controlledContent(storedPayload) === controlledContent(envelope.payload)) {
      const stored = parseRecord(target.content, target.path);
      if (stored.success && stored.envelope) {
        return {
          success: true,
          envelope: {
            ...stored.envelope,
            meta: {
              ...stored.envelope.meta,
              path: target.path,
              commitSha: target.sha,
              contentSha: target.sha,
            },
          },
          // AM-3 (fix cycle 1 / D1): explicit no-op signal — the handler
          // uses it to skip the full index rebuild (no write happened).
          // Absent on every real write (optional-and-true, never false).
          unchanged: true,
        };
      }
      // Stored content no longer parses (corrupt file): fall through and let
      // the normal write path surface its own failure rather than guessing.
    }
    
    // Serialize to YAML
    const content = serializeRecord(envelope);
    
    // Update file — or, for a seed candidate, PROMOTE: a single createFile
    // at the generatePath convention (same as createUnlocked, so the fast
    // path-scan resolves it afterwards). create-or-fail is the durability
    // wall: nothing before this point touched the repo, and a failed
    // createFile commits nothing — no half-written window, zero residue on
    // refusal. The commit message carries the provenance in human-visible
    // form.
    const commitMessage = message
      || (target.mode === 'seed'
        ? `Promote seed record ${envelope.recordId} from ${target.path} (seed content ${target.fingerprint})`
        : `Update ${envelope.recordId}`);
    const promotionPath = target.mode === 'seed'
      ? generatePath({
          recordId: envelope.recordId,
          kind: String((envelope.payload as Record<string, unknown>).kind ?? envelope.meta?.kind ?? 'unknown'),
          slug: String((envelope.payload as Record<string, unknown>).title ?? (envelope.payload as Record<string, unknown>).name ?? ''),
          baseDir: this.config.baseDir,
          ...(this.linksFromPayload(envelope.payload as Record<string, unknown>) !== undefined
            ? { links: this.linksFromPayload(envelope.payload as Record<string, unknown>)! }
            : {}),
        })
      : target.path;

    try { await this.useGuard?.(envelope,source); }
    catch (e) { return {success:false,error:'QMS_INTEGRITY: '+(e instanceof Error ? e.message : 'Source verification failed')}; }
    const writeFile = async () => target.mode === 'seed'
      ? await this.repo.createFile({
          path: promotionPath,
          content,
          message: commitMessage,
          author: controlled(envelope) ? 'CL Controlled Publisher' : this.config.author,
          email: controlled(envelope) ? 'publisher@computable-lab.invalid' : this.config.email,
        })
      : await this.repo.updateFile({
          path: promotionPath,
          content,
          message: commitMessage,
          sha,
          author: controlled(envelope) ? 'CL Controlled Publisher' : this.config.author,
          email: controlled(envelope) ? 'publisher@computable-lab.invalid' : this.config.email,
        });
    const result = this.boundary
      ? await this.boundary.persist(envelope, promotionPath, content, target.content, commitMessage, !!(skipValidation || skipLint), writeFile, this.deferPublication)
      : await writeFile();

    if (!result.success) {
      return {
        success: false,
        error: result.error || (target.mode === 'seed' ? 'Failed to promote seed record' : 'Failed to update file'),
      };
    }
    
    // Update cache
    if (result.commit) {
      this.pathCache.set(envelope.recordId, { path: promotionPath, sha: result.commit.sha });
    }

    // Lifecycle-bypass self-report (spec §10 gap): a managed state changed
    // without the gate. A scoped store stages and awaits the audit in the
    // same unit. The filesystem compatibility path remains best-effort.
    const collab = this.lifecycleBypassAudit;
    if (collab) {
      const nextPayload = envelope.payload;
      const lifecycleId =
        nextPayload && typeof nextPayload === 'object'
          ? (nextPayload as Record<string, unknown>).lifecycleId
          : undefined;
      if (typeof lifecycleId === 'string' && collab.engine.isLoaded(lifecycleId)) {
        // Actor resolution: options.actor (caller-declared) → envelope meta
        // updatedBy (not a declared RecordMeta field today; probed defensively)
        // → meta.createdBy (nearest declared provenance) → 'unknown'.
        const metaAny = envelope.meta as Record<string, unknown> | undefined;
        const actor =
          options.actor ??
          (typeof metaAny?.updatedBy === 'string' ? metaAny.updatedBy : undefined) ??
          envelope.meta?.createdBy ??
          'unknown';
        const event = detectLifecycleBypass(collab.engine, {
          previousPayload,
          nextPayload,
          ...(options.viaLifecycleApi !== undefined ? { viaLifecycleApi: options.viaLifecycleApi } : {}),
          actor,
          recordId: envelope.recordId,
        });
        if (event) {
          if (this.transactionalAudit) await collab.audit.append(event);
          else void collab.audit.append(event).catch(() => {});
        }
      }
    }
    
    // Build meta without undefined values
    const updatedMeta: RecordMeta = {
      ...envelope.meta,
      path: promotionPath,
      ...(await this.repo.getFile(promotionPath).then(file => file ? { commitSha: file.sha, contentSha: file.sha, ...(file.gitCommit ? { gitCommit: file.gitCommit } : {}) } : {})),
    };

    const finalEnvelope = { ...envelope, meta: updatedMeta };
    await this.fireUpsertHook(finalEnvelope);

    // Typed provenance marker (OQ2 handler consumes it for the audit
    // append): seed path + seed content fingerprint at read time.
    const promotion: SeedPromotion | undefined =
      target.mode === 'seed'
        ? { seedPath: target.path, seedContentSha: target.fingerprint }
        : undefined;

    return {
      success: true,
      envelope: finalEnvelope,
      ...(validation !== undefined ? { validation } : {}),
      ...(lint !== undefined ? { lint } : {}),
      ...(result.commit !== undefined ? {
        commit: {
          sha: result.commit.sha,
          message: result.commit.message,
          timestamp: result.commit.timestamp,
        },
      } : {}),
      ...(promotion !== undefined ? { promotion } : {}),
    };
  }

  /**
   * Delete a record.
   */
  async delete(options: DeleteRecordOptions): Promise<StoreResult> {
    if (designReadOnly.getStore()) return { success: false, error: 'Design views are read-only' };
    if (this.transactions) {
      const scoped = this.transactions.current();
      return scoped ? scoped.delete(options) : this.transactions.standalone('delete', options);
    }

    return withRecordLock(this, `write:${options.recordId}`, () => this.deleteUnlocked(options));
  }

  private async deleteUnlocked(options: DeleteRecordOptions): Promise<StoreResult> {
    const { recordId, expectedSha, message } = options;
    
    // Find existing record
    const existing = await this.findRecordPath(recordId);
    if (!existing) {
      // OQ1 ruling: delete() stays seed-refused — factory defaults must not
      // be erasable through a data-dir delete a re-seed would resurrect
      // anyway (archive semantics belong to the lifecycle layer). The store
      // error is message-only clearer than the generic 'Record not found'
      // so the read/write disagreement stops being mysterious. No behavior
      // change, no kind names.
      if (this.findSeedRecordPath(recordId)) {
        return {
          success: false,
          error: `Record ${recordId} resolves from seed; seed records cannot be deleted`,
        };
      }
      return {
        success: false,
        error: `Record not found: ${recordId}`,
      };
    }
    
    // Get current file to verify SHA
    const file = await this.repo.getFile(existing.path);
    if (!file) {
      return {
        success: false,
        error: `File not found: ${existing.path}`,
      };
    }
    
    const storedPayload = parseRecord(file.content, existing.path).envelope?.payload as Record<string, unknown> | undefined;
    const retained = parseRecord(file.content, existing.path).envelope;
    if (!retained || retained.recordId !== recordId || controlled(retained) || this.boundary?.protected(retained,existing.path)) {
      return { success:false, error:'RETENTION: archive the document. Physical deletion is disabled.' };
    }
    if (!storedPayload) return { success: false, error: "Record unavailable" };
    // Same config-injected append-only backstop as update() (§3.2).
    if (frozenKnowledgeRecord(storedPayload) || ['record-revision', 'signature', 'audit-event', 'analysis-decision', ...(this.config.appendOnlyKinds ?? [])].includes(String(storedPayload?.kind))) {
      return { success: false, error: 'APPEND_ONLY: immutable records cannot be deleted' };
    }

    // Check expected SHA if provided
    const sha = expectedSha || file.sha;
    if (expectedSha && file.sha !== expectedSha) {
      return {
        success: false,
        error: `SHA mismatch: expected ${expectedSha}, got ${file.sha}`,
      };
    }

    // L2-RECORD-DELETE-DEPENDENTS-1: check for referrers BEFORE deleting
    const allRecords = await this.list();
    const referrers = findReferrers(allRecords, recordId);

    if (referrers.length > 0) {
      // Partition into cascade vs refuse
      const cascadeRefs: typeof referrers = [];
      const refuseRefs: typeof referrers = [];
      for (const ref of referrers) {
        const action = resolveDeleteAction(this.cascadePolicy, ref);
        if (action === 'cascade') {
          cascadeRefs.push(ref);
        } else {
          refuseRefs.push(ref);
        }
      }

      if (refuseRefs.length > 0) {
        // Some references refuse — abort the delete entirely
        const refuseIds = refuseRefs.map(r => r.recordId);
        return {
          success: false,
          error: `HAS_DEPENDENTS: ${refuseIds.join(', ')}`,
          ...(refuseIds.length > 0 ? { referrers: refuseIds } : {}),
        };
      }

      // All referrers are cascade — collect their paths for atomic deletion
      const filesToDelete: Array<{ path: string; content?: string; operation: 'delete' }> = [
        { path: existing.path, operation: 'delete' },
      ];
      const cascadedIds: string[] = [];

      for (const ref of cascadeRefs) {
        const refRecord = allRecords.find(r => r.recordId === ref.recordId);
        if (refRecord?.meta?.path) {
          filesToDelete.push({ path: refRecord.meta.path, operation: 'delete' });
          cascadedIds.push(ref.recordId);
        }
      }

      // Atomic commit: delete the target + all cascade dependents in ONE commit
      const commitMessage = message || `Delete ${recordId}${cascadedIds.length > 0 ? ` (cascade: ${cascadedIds.join(', ')})` : ''}`;

      // Use commitFiles for atomic operation. The repo adapter may be GitRepoAdapter
      // (which has commitFiles) or a test adapter — we duck-type to support both.
      const repoWithCommitFiles = this.repo as { commitFiles?(options: { files: typeof filesToDelete; message: string; push?: boolean }): Promise<import('../repo/types.js').FileOperationResult> };
      let result: import('../repo/types.js').FileOperationResult;

      if (typeof repoWithCommitFiles.commitFiles === 'function') {
        result = await repoWithCommitFiles.commitFiles({
          files: filesToDelete,
          message: commitMessage,
          push: false,
        });
      } else {
        // Fallback for LocalRepoAdapter (tests without commitFiles)
        // Delete each file individually — this is NOT the production path
        result = await this.repo.deleteFile({
          path: existing.path,
          sha,
          message: commitMessage,
        });
        for (let i = 1; i < filesToDelete.length; i++) {
          const entry = filesToDelete[i];
          if (!entry) throw new Error(`filesToDelete[${i}] is undefined`);
          const depPath = entry.path;
          const depFile = await this.repo.getFile(depPath);
          await this.repo.deleteFile({
            path: depPath,
            sha: depFile?.sha ?? '',
            message: commitMessage,
          });
        }
      }

      if (!result.success) {
        return {
          success: false,
          error: result.error || 'Failed to delete files',
        };
      }

      // Clear caches for deleted records
      this.pathCache.delete(recordId);
      for (const depId of cascadedIds) {
        this.pathCache.delete(depId);
      }

      // Fire hooks for cascaded deletions
      await this.fireDeleteHook(recordId);
      for (const depId of cascadedIds) {
        await this.fireDeleteHook(depId);
      }

      return {
        success: true,
        ...(result.commit !== undefined ? {
          commit: {
            sha: result.commit.sha,
            message: result.commit.message,
            timestamp: result.commit.timestamp,
          },
        } : {}),
        ...(cascadedIds.length > 0 ? { cascaded: cascadedIds } : {}),
      };
    }

    // No referrers — proceed with simple delete
    const commitMessage = message || `Delete ${recordId}`;
    const result = await this.repo.deleteFile({
      path: existing.path,
      sha,
      message: commitMessage,
    });
    
    if (!result.success) {
      return {
        success: false,
        error: result.error || 'Failed to delete file',
      };
    }
    
    // Remove from cache
    this.pathCache.delete(recordId);

    await this.fireDeleteHook(recordId);

    return {
      success: true,
      ...(result.commit !== undefined ? {
        commit: {
          sha: result.commit.sha,
          message: result.commit.message,
          timestamp: result.commit.timestamp,
        },
      } : {}),
    };
  }

  /**
   * Validate a record against its schema.
   */
  async validate(envelope: RecordEnvelope): Promise<ValidationResult> {
    // Check if schema is loaded
    if (!this.validator.hasSchema(envelope.schemaId)) {
      return {
        valid: false,
        errors: [{
          path: '/',
          message: `Schema not found: ${envelope.schemaId}`,
          keyword: 'schema',
        }],
      };
    }
    
    return this.validator.validate(envelope.payload, envelope.schemaId);
  }
  
  /**
   * Lint a record against rules.
   */
  async lint(envelope: RecordEnvelope): Promise<LintResult> {
    return this.lintEngine.lint(envelope.payload, envelope.schemaId);
  }
  
  /**
   * Check if a record exists.
   */
  async exists(recordId: string): Promise<boolean> {
    const entry = await this.findRecordPath(recordId);
    return entry !== null && (await this.get(recordId)) !== null;
  }
  
  /**
   * Clear the path cache.
   */
  clearCache(): void {
    this.pathCache.clear();
    this.seedPathCache.clear();
  }
}

/**
 * Create a new RecordStore instance.
 */
export function createRecordStore(
  repo: RepoAdapter,
  validator: AjvValidator,
  lintEngine: LintEngine,
  config?: RecordStoreConfig
): RecordStoreImpl {
  return new RecordStoreImpl(repo, validator, lintEngine, config);
}
