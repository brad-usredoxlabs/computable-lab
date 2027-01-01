import type { RecordOperation } from '../transactions/recordOperation.js';
import type { MintPrincipalRefusal } from '../security/AuthorizationService.js';
import type { RecordTransactionOutcome, RecordTransactionNotification } from './transactionTypes.js';
import type { TransactionRequest, TransactionResult } from '../transactions/contract.js';
/**
 * Types for Record Store.
 * 
 * The Record Store orchestrates:
 * - YAML parsing/serialization
 * - Schema validation (via Ajv)
 * - Lint validation (via LintEngine)
 * - File operations (via RepoAdapter)
 * 
 * It has NO schema-specific logic. Domain rules live in specs.
 */

import type { ValidationResult, LintResult } from '../types/common.js';
import type { RecordEnvelope, RecordMeta } from '../types/RecordEnvelope.js';

// Re-export for convenience
export type { RecordEnvelope, RecordMeta };

/**
 * Provenance marker surfaced on a StoreResult when a seed-resolved record is
 * promoted into the working data dir by a first authorized, valid write
 * (QMS7-2 copy-on-write). The seed dir itself is never written; the marker
 * records WHERE the promoted content came from and the fingerprint of the
 * seed content at read time (the adapter sha256-40 derivation).
 */
export interface SeedPromotion {
  /** Absolute path of the seed file the content was copied from. */
  seedPath: string;
  /** sha256 hex (first 40 chars) of the seed file content at read time. */
  seedContentSha: string;
}

/**
 * Result of a store operation.
 */
export interface StoreResult {
  /** Whether the operation succeeded */
  success: boolean;
  transaction?: TransactionResult;
  /** Declared grants/owners refused while planning the atomic owner policy. */
  mintRefusals?: MintPrincipalRefusal[];
  /** The envelope (if operation produced one) */
  envelope?: RecordEnvelope;
  /** Validation result (if validation was performed) */
  validation?: ValidationResult;
  /** Lint result (if linting was performed) */
  lint?: LintResult;
  /** Error message (if operation failed) */
  error?: string;
  /** Commit info (if operation committed) */
  commit?: {
    sha: string;
    message: string;
    timestamp: string;
  };
  /**
   * Present ONLY when this write promoted a seed-resolved record into the
   * data dir (QMS7-2). Optional-and-absent: constructed with conditional
   * spreads, never assigned undefined (exactOptionalPropertyTypes).
   */
  promotion?: SeedPromotion;
  /**
   * L1-RECORD-LOCK-GUARD-1 (AM-3, fix cycle 1 / D1): present (true) ONLY when
   * the write was a true no-op: nothing was written, promoted, validated,
   * linted, indexed or audited — the stored envelope was returned as-is with
   * its stored sha, and no write hook fired. Handlers gate post-write side
   * effects (e.g. the index rebuild) on this marker. Literal `true` only,
   * never `false`: absence means a real write happened.
   */
  unchanged?: true;
  /**
   * L2-RECORD-DELETE-DEPENDENTS-1: referrer record IDs that blocked deletion
   * (HAS_DEPENDENTS refusal). Present only on a failed delete result.
   * Absent (not `undefined`) when there are no blocking referrers.
   */
  referrers?: string[];
  /**
   * L2-RECORD-DELETE-DEPENDENTS-1: record IDs cascade-deleted with this
   * operation. Present only on a successful delete result when cascade
   * occurred. Absent (not `undefined`) when no cascade happened.
   */
  cascaded?: string[];
}

/**
 * Filter options for listing records.
 */
export interface RecordFilter {
  /** Filter by record kind */
  kind?: string;
  /** Filter by schema ID */
  schemaId?: string;
  /** Filter by ID prefix */
  idPrefix?: string;
  /** Maximum records to return */
  limit?: number;
  /** Offset for pagination */
  offset?: number;
}

/**
 * Options for creating a record.
 */
export interface CreateRecordOptions {
  /** Limit the initial ACL of an explicitly private record, including an atomic transaction mint. */
  visibilityLimit?: 'creator-private';
  /** Trusted calling actor; otherwise creation provenance is used when available. */
  actor?: string;
  /** The record envelope to create */
  envelope: RecordEnvelope;
  /** Commit message */
  message?: string;
  /** Skip validation (use with caution) */
  skipValidation?: boolean;
  /** Skip linting (use with caution) */
  skipLint?: boolean;
}

/**
 * Options for updating a record.
 */
export interface UpdateRecordOptions {
  /** The record envelope to update */
  envelope: RecordEnvelope;
  /** Expected SHA for optimistic locking */
  expectedSha?: string;
  /** Commit message */
  message?: string;
  /** Skip validation (use with caution) */
  skipValidation?: boolean;
  /** Skip linting (use with caution) */
  skipLint?: boolean;
  /**
   * Set by the record API when the write already passed through the
   * lifecycle gate (checkLifecycleTransition) AND actually changes the
   * lifecycle state value. Suppresses the lifecycle-bypass audit detector.
   */
  viaLifecycleApi?: boolean;
  /**
   * Trusted acting user/agent identifier. Binds standalone transaction
   * attribution, committed authorization and bypass audit provenance.
   */
  actor?: string;
}

/**
 * Options for deleting a record.
 */
export interface DeleteRecordOptions {
  actor?: string;
  /** Record ID to delete */
  recordId: string;
  /** Expected SHA for optimistic locking */
  expectedSha?: string;
  /** Commit message */
  message?: string;
}

/**
 * Options for getting a record.
 */
export interface GetRecordOptions {
  /** Record ID to get */
  recordId: string;
  /** Include validation result */
  validate?: boolean;
  /** Include lint result */
  lint?: boolean;
}

/**
 * RecordStore interface.
 */
export interface RecordStore {
  /** Trusted application boundaries may join the current unit and stage non-record files. */
  serviceIdentity?(): string;
  operationActor?(): string | undefined;
  withActor?<T>(actor:string,work:()=>Promise<T>):Promise<T>;
  serviceTransaction?<T>(request:TransactionRequest,work:(store:RecordStore)=>Promise<T>):Promise<RecordTransactionOutcome<T>>;
  preparingRecords?(): boolean;
  preparationDecision?<T>(work:()=>Promise<T>):Promise<T>;
  findTransaction?(request: TransactionRequest): Promise<TransactionResult|null>;
  prepareRecords?<T>(prepare:(store:RecordStore)=>Promise<T>):Promise<{value:T;apply:()=>Promise<void>}>;
  /** Internal, host-authorized working data only. Never a record or tool API. */
  stageProvisionalScope?(scopeHash:string, content:string, verify:()=>void):Promise<void>;
  stageTransactionValue?(request: TransactionRequest, value: unknown): Promise<void>;
  transactionValue?(request: TransactionRequest, receipt: import('../transactions/contract.js').PublishedTransactionReceipt): Promise<unknown>;
  activeTransaction?(): TransactionRequest | undefined;
  transactionRepository?(): import('../repo/types.js').RepoAdapter | undefined;
  hasTransactionWrites?(): boolean;
  /** Present on transactional stores; derive identity/durability from the configured backend. */
  transactionRequest?(operation: RecordOperation): Promise<TransactionRequest>;
  transaction?<T>(request:TransactionRequest,work:(store:RecordStore)=>Promise<T>):Promise<RecordTransactionOutcome<T>>;
  withCommittedSnapshot?<T>(read:(store:RecordStore)=>Promise<T>):Promise<T>;
  recoverTransaction?(request:TransactionRequest):Promise<TransactionResult>;
  replayPendingIndexes?():Promise<number>;

  /**
   * Get a record by ID.
   */
  get(recordId: string): Promise<RecordEnvelope | null>;
  getVerifiedCommit?(recordId: string, expectedSha?: string, ancestorCommit?: string): Promise<string | undefined>;

  /**
   * Get a record by its repo-relative file path. Skips the recordId→path
   * lookup, so callers that already know the path (e.g. from an index)
   * avoid a recursive directory scan.
   */
  getByPath(path: string): Promise<RecordEnvelope | null>;

  /**
   * Get a record with validation/lint results.
   */
  getWithValidation(options: GetRecordOptions): Promise<StoreResult>;
  
  /**
   * List records.
   */
  list(filter?: RecordFilter): Promise<RecordEnvelope[]>;
  
  /**
   * Create a new record.
   */
  create(options: CreateRecordOptions): Promise<StoreResult>;
  
  /**
   * Update an existing record.
   */
  update(options: UpdateRecordOptions): Promise<StoreResult>;
  
  /**
   * Delete a record.
   */
  delete(options: DeleteRecordOptions): Promise<StoreResult>;
  
  /**
   * Validate a record against its schema.
   */
  validate(envelope: RecordEnvelope): Promise<ValidationResult>;
  
  /**
   * Lint a record against rules.
   */
  lint(envelope: RecordEnvelope): Promise<LintResult>;
  
  /**
   * Check if a record exists.
   */
  exists(recordId: string): Promise<boolean>;
}

/**
 * Configuration for RecordStore.
 */
export interface RecordStoreConfig {
  /** Base directory for records (default: 'records') */
  baseDir?: string;
  /** Default commit author */
  author?: string;
  /** Default commit email */
  email?: string;
  /** Absolute path to local seed records directory (e.g. /app/records/seed).
   *  When set, list() merges built-in seed records that don't exist in the
   *  connected lab repo. */
  seedDir?: string;
  /** Read-only catalog entries. Repository and installed seed records take priority. */
  catalogDefaults?: readonly RecordEnvelope[];
  /**
   * Optional write-side hook fired after a successful create / update / delete.
   * Used by the JSON-LD index to mirror record changes. Hook failures are
   * logged but do not fail the originating write — indexing is downstream.
   */
  writeHook?: RecordStoreWriteHook;
  /**
   * Extra append-only kinds enforced by the store-level backstop, ON TOP of
   * the governance triple the store already hardcodes (record-revision /
   * signature / audit-event). The server passes the SAME appConfig list the
   * record API walls read (server.ts getAppendOnlyKinds), so a service that
   * bypasses the API (e.g. a future extraction pass calling store.update
   * directly) hits the identical wall. Evaluated generically — no domain
   * kind is hardcoded beyond the triple already hardcoded here.
   */
  appendOnlyKinds?: string[];
  /**
   * Content-lock policy resolver (L1-RECORD-LOCK-GUARD-1, AM-2): given a
   * record's lifecycleId, return the declared set of states the lifecycle
   * YAML marks `contentLocked: true`, or `undefined` when that lifecycle is
   * not loaded by the resolver (explicit fail-open — see
   * lifecycle/contentLockDefault.ts). Production wires the server's OWN
   * loaded LifecycleEngine (server.ts, AM-10); test harnesses and CLI
   * scripts fall back to the shared default engine. The store must NOT
   * re-invent a state list — the policy is declared lifecycle DATA read
   * through this resolver (AM-7 bait 15).
   */
  contentLockedStates?: (lifecycleId: string) => ReadonlySet<string> | undefined;
  /**
   * Path to the reference-cascade policy YAML (L2-RECORD-DELETE-DEPENDENTS-1).
   * When absent or undefined the store uses an empty policy (default-refuse,
   * fail-closed). The path is caller-supplied — no default filename is
   * hardcoded here.
   */
  cascadePolicyPath?: string;
}

/**
 * Write-side hook invoked by `RecordStore` after a successful mutation.
 * Implementations should be idempotent and fast; long-running work should
 * be queued onto a background job.
 */
export interface RecordStoreWriteHook {
  /** One durable notification per write set. loadCurrent runs under the consumer's projection lock. */
  onCommit?(notification:RecordTransactionNotification):void|Promise<void>;

  onUpsert(envelope: RecordEnvelope): void | Promise<void>;
  onDelete(recordId: string): void | Promise<void>;
}
