/**
 * L2-JOURNEY-CHECKPOINT-1 (unit cpstore3) — the pending-intent checkpoint store: a
 * sibling of AiThreadStore, not a new subsystem. A parked prompt is persisted BESIDE
 * its chat thread at `{rootDir}/{userId}/{endpoint}/{scope}/{threadId}.checkpoint.json.d/{idHash}.json`
 * (tmp-then-rename) so a page reload, browser-back, or second tab still returns to
 * the pending prompt (Brad 2026-11-11: "Durable: stored with the chat thread").
 * The former single-file location remains readable for checkpoints created
 * before per-checkpoint retention was added.
 * Validation authority: checkpointContract.ts ONLY (the one Ajv seam — the store never
 * writes a document the contract would reject). Divergence: the committed
 * validateContextDelta takes no mode argument, so the injection-mode refusal is applied
 * HERE as the named `injection-refused` diagnostic (the committed module is the authority
 * and is not edited). Consumption-once (acceptance case e): resume's compare-and-set runs
 * under an in-process serialisation keyed by the checkpoint FILE PATH — a module-level
 * Map<string, Promise> chain shared by every store instance (two tabs = two instances; a
 * per-instance chain would let a double resume through); `version_conflict` is never
 * swallowed into load()'s null. An OS file lock also serializes server processes,
 * and the kernel releases that lock if the owning process exits.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { validateCheckpoint, validateContextDelta, type ContractDiagnostic, type ContextDelta, type PendingIntentCheckpoint } from '../compiler/journey/checkpointContract.js';
import type { RestoreVerdict } from '../compiler/journey/checkpointRestoreCheck.js';
import { DEFAULT_THREAD_SCOPE, isValidThreadSegment } from './AiThreadStore.js';
import { withFileLock } from '../repo/withFileLock.js';

export interface PendingIntentStoreOptions {
  rootDir: string;
  userId: string;
  endpoint: string;
  /** Absent scope lands under the reserved DEFAULT_THREAD_SCOPE segment (as for the sibling store). */
  scope?: string;
  threadId: string;
  /**
   * Origin-record revision check consulted on resume, BEFORE the status 'resumed' document is
   * built. A blocked verdict refuses with the verdict's OWN named code (the store re-implements
   * no comparison — restoreCheckpoint is the one authority) and writes nothing: the document
   * stays 'pending', the version is untouched, and no receipt exists. Absent = today's
   * behaviour (no default that pretends a check ran; it is a declared dependency, not a guess).
   */
  originCheck?: (checkpoint: PendingIntentCheckpoint) => Promise<RestoreVerdict>;
}

/** All REQUIRED: an absent field is a type error, never a silently-`undefined` receipt field (exactOptionalPropertyTypes). */
export interface ResumeInput { expectedVersion: number; receiptId: string; resumedAt: string; resumedBy: string; outcome: string; delta?: ContextDelta }

export type SaveResult = { ok: true } | { ok: false; diagnostics: ContractDiagnostic[] };
export type ResumeResult = { ok: true; checkpoint: PendingIntentCheckpoint } | { ok: false; diagnostics: ContractDiagnostic[] };
/** The success arm carries the CONFIRMED document id (it equals the requested id only because the store compared them) — the caller must never echo the path segment instead. */
export type AttachResult = { ok: true; delta: ContextDelta; checkpointId: string; version: number } | { ok: false; diagnostics: ContractDiagnostic[] };

/** Named store-level "no checkpoint" — distinct from version_conflict, so the caller can tell "none here" from "already resumed". */
const DIAG_NOT_FOUND: ContractDiagnostic = {
  code: 'checkpoint-not-found',
  path: '/checkpoint_id',
  message: 'no checkpoint document is stored for this thread: absent file, malformed JSON, or a mismatched checkpoint_id — never a fallback read of a sibling thread or "most recently updated"',
};

/** The CAS-loser diagnostic (store-level; the contract owns no store codes) — the message states WHICH rule refused. */
function versionConflict(message: string): ContractDiagnostic {
  return { code: 'version_conflict', path: '/concurrency_version', message };
}

/** Keep a delta ID immutable. An identical retry reuses the existing array. */
function appendDelta(doc: PendingIntentCheckpoint, delta: ContextDelta): ContextDelta[] | null {
  const deltas = doc.context_deltas ?? [];
  const existing = deltas.find(item => item.delta_id === delta.delta_id);
  if (existing) return isDeepStrictEqual(existing, delta) ? deltas : null;
  return [...deltas, delta];
}

/** In-process serialisation keyed by the checkpoint FILE PATH: a module-level Map<string, Promise> chain — every operation awaits the previous one on the same path. Module-level on purpose: the two-tab double-resume fires on two store instances, so a per-instance map would not order them. */
const chains = new Map<string, Promise<unknown>>();

export class PendingIntentStore {
  private readonly userId: string;
  private readonly endpoint: string;
  private readonly scopeSeg: string;
  private readonly threadId: string;
  private readonly filePath: string;
  /** Declared dependency, not a guess: absent (undefined) = no check, exactly today's behaviour. */
  private readonly originCheck: PendingIntentStoreOptions['originCheck'];

  constructor(options: PendingIntentStoreOptions) {
    this.userId = segment(options.userId, 'userId');
    this.endpoint = segment(options.endpoint, 'endpoint');
    // Sanitise with the sibling store's exported alphabet guard (one source of truth), so a `..` scope cannot escape rootDir.
    this.scopeSeg = segment(options.scope ?? DEFAULT_THREAD_SCOPE, 'scope');
    this.threadId = segment(options.threadId, 'threadId');
    this.filePath = join(options.rootDir, this.userId, this.endpoint, this.scopeSeg, `${this.threadId}.checkpoint.json`);
    this.originCheck = options.originCheck;
  }

  /** Order one operation on this file behind all previous ones; the chain never rejects, so a failure cannot wedge later ones. */
  private withLock<T>(task: () => Promise<T>): Promise<T> {
    const prev = chains.get(this.filePath) ?? Promise.resolve();
    const run = prev.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      return withFileLock(`${this.filePath}.lock`, task);
    });
    chains.set(this.filePath, run.then(() => undefined, () => undefined));
    return run;
  }

  /** validateCheckpoint FIRST (the contract is the only authority); refuse with its diagnostics on any rule; only then tmp-then-rename. */
  async save(checkpoint: unknown): Promise<SaveResult> {
    const result = validateCheckpoint(checkpoint);
    if (!result.valid) return { ok: false, diagnostics: result.diagnostics };
    return this.withLock(async () => {
      const stored = await this.load(result.checkpoint.checkpoint_id);
      if (stored) {
        if (isDeepStrictEqual(stored, result.checkpoint)) return { ok: true };
        if (result.checkpoint.concurrency_version !== stored.concurrency_version + 1 || stored.status === 'resumed')
          return { ok: false, diagnostics: [versionConflict('A newer checkpoint or its completion is already saved.')] };
        if (!isDeepStrictEqual(stored.context_deltas, result.checkpoint.context_deltas))
          return { ok: false, diagnostics: [versionConflict('Update context deltas through the attachment operation.')] };
      }
      await this.writeAtomic(result.checkpoint);
      return { ok: true };
    });
  }

  /** Absent file, malformed JSON, or a mismatched checkpoint_id => null — NO-FALLBACK: never a sibling thread's file. */
  async load(checkpointId: string): Promise<PendingIntentCheckpoint | null> {
    const doc = await this.readDocument(checkpointId);
    return doc !== null && doc.checkpoint_id === checkpointId ? doc : null;
  }

  /** The compare-and-set under the same path lock: refuse with a named `version_conflict` when concurrency_version !== expectedVersion or status is already 'resumed'; else write status 'resumed' + the resume receipt + concurrency_version + 1. Exactly ONE call may win. */
  async resume(checkpointId: string, input: ResumeInput): Promise<ResumeResult> {
    return this.withLock(async () => {
      const doc = await this.readDocument(checkpointId);
      if (doc === null || doc.checkpoint_id !== checkpointId) return { ok: false, diagnostics: [DIAG_NOT_FOUND] };
      if (doc.concurrency_version !== input.expectedVersion) {
        return { ok: false, diagnostics: [versionConflict(`stored concurrency_version ${doc.concurrency_version} !== expected ${input.expectedVersion}: a concurrent resume won first`)] };
      }
      if (doc.status !== 'pending' && doc.status !== 'resumable') {
        return { ok: false, diagnostics: [versionConflict(`checkpoint ${doc.checkpoint_id} cannot resume from status ${doc.status}`)] };
      }
      // L2-JOURNEY-FALSIFY-1 (u1refdrill): consult the origin-record revision check (the ONE
      // authority — restoreCheckpoint; the store re-implements no token comparison) BEFORE
      // building the status 'resumed' document. A blocked verdict refuses with the verdict's
      // OWN named code and writes NOTHING: the document stays 'pending', the version is
      // untouched, and no receipt is minted — a refused resume consumes nothing.
      if (this.originCheck !== undefined) {
        const verdict = await this.originCheck(doc);
        if (!verdict.restorable) {
          return { ok: false, diagnostics: [{ code: verdict.code, path: '/origin/record_revisions', message: verdict.message }] };
        }
      }
      // Re-run the one seam on the result before it hits disk; receipt fields come from REQUIRED inputs (never `undefined`).
      const deltas = input.delta ? appendDelta(doc, input.delta) : doc.context_deltas;
      if (deltas === null) return { ok: false, diagnostics: [versionConflict('A different delta already has this ID.')] };
      const next = validateCheckpoint({
        ...doc,
        ...(deltas && { context_deltas: deltas }),
        status: 'resumed',
        concurrency_version: doc.concurrency_version + 1,
        resume_receipt: {
          receipt_id: input.receiptId,
          ...(input.delta && { delta_id: input.delta.delta_id }),
          resumed_at: input.resumedAt,
          resumed_by: input.resumedBy,
          outcome: input.outcome,
        },
      });
      if (!next.valid) return { ok: false, diagnostics: next.diagnostics };
      await this.writeAtomic(next.checkpoint);
      return { ok: true, checkpoint: next.checkpoint };
    });
  }

  /** Validate with the contract seam; REFUSE in injection mode a delta declaring request_revision (named `injection-refused`) — applied here because the committed validateContextDelta takes no mode argument. The named checkpoint must BE the parked document: read once, compare its own checkpoint_id (checkpoint-not-found on absent/mismatch, never a fallback). */
  async attachDelta(delta: unknown, checkpointId: string): Promise<AttachResult> {
    const result = validateContextDelta(delta);
    if (!result.valid) return { ok: false, diagnostics: result.diagnostics };
    if (result.delta.request_revision !== undefined) {
      return { ok: false, diagnostics: [{
        code: 'injection-refused',
        path: '/request_revision',
        message: 'delta declares request_revision: it would change the request quantity/targets/purpose, which forbids silent injection into the pending prompt',
      }] };
    }
    return this.withLock(async () => {
      const doc = await this.load(checkpointId);
      if (!doc) return { ok: false, diagnostics: [DIAG_NOT_FOUND] };
      const deltas = appendDelta(doc, result.delta);
      if (!deltas) return { ok: false, diagnostics: [versionConflict('A different delta already has this ID.')] };
      let version = doc.concurrency_version;
      if (deltas !== doc.context_deltas) {
        if (doc.status !== 'pending' && doc.status !== 'resumable')
          return { ok: false, diagnostics: [versionConflict(`Cannot attach to a ${doc.status} checkpoint.`)] };
        version++;
        await this.writeAtomic({ ...doc, context_deltas: deltas, concurrency_version: version });
      }
      return { ok: true, checkpointId, delta: result.delta, version };
    });
  }

  /** Raw read: null on absent OR malformed JSON (never a partial interpretation); other I/O errors propagate. */
  private checkpointPath(checkpointId: string): string {
    const key = createHash('sha256').update(checkpointId).digest('hex');
    return join(`${this.filePath}.d`, `${key}.json`);
  }

  private async readDocument(checkpointId: string): Promise<PendingIntentCheckpoint | null> {
    try {
      let contents;
      try {
        contents = await readFile(this.checkpointPath(checkpointId), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        // Older installations stored one checkpoint beside the thread. The
        // caller still verifies its ID, and the next mutation writes its own file.
        contents = await readFile(this.filePath, 'utf8');
      }
      const parsed = validateCheckpoint(JSON.parse(contents));
      return parsed.valid ? parsed.checkpoint : null;
    } catch (err) {
      if (err instanceof SyntaxError || (err as NodeJS.ErrnoException).code === 'ENOENT') return null; // malformed or absent: NO-FALLBACK
      throw err;
    }
  }

  /** tmp-then-rename (the sibling store's idiom): a crash mid-write cannot leave a truncated file; atomic per OS, NOT a lock. */
  private async writeAtomic(doc: PendingIntentCheckpoint): Promise<void> {
    const finalPath = this.checkpointPath(doc.checkpoint_id);
    await mkdir(dirname(finalPath), { recursive: true });
    const tmpPath = `${finalPath}.${randomUUID()}.tmp`;
    await writeFile(tmpPath, JSON.stringify(doc, null, 2), 'utf8');
    await rename(tmpPath, finalPath);
  }
}

/** Refuse traversal / dots-only / non-alphabet segments via the sibling store's exported guard (one source of truth for the id alphabet). */
function segment(value: string, field: string): string {
  if (!isValidThreadSegment(value)) throw new Error(`${field} contains unsupported characters: ${value}`);
  return value;
}
