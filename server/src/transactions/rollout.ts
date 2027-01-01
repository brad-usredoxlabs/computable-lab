import { z } from 'zod';
import { TransactionContractError, type TransactionCapabilities, type TransactionResult } from './contract.js';

/** Operational rollback stops new saves. It never selects a serial publisher. */
export const transactionRolloutSchema = z.object({
  publicationMode: z.enum(['enabled', 'read-only']).default('enabled'),
}).strict();
export type PublicationMode = z.infer<typeof transactionRolloutSchema>['publicationMode'];
export function publicationMode(value: unknown): PublicationMode {
  return transactionRolloutSchema.parse(value === undefined ? {} : value).publicationMode;
}
export function assertPublicationEnabled(mode: PublicationMode): void {
  if (mode === 'read-only') throw new TransactionContractError('forbidden',
    'New saves are disabled by transactions.publicationMode=read-only. Committed receipt recovery remains available.');
}

/** Bounded process-local counters: no scientific input, actor IDs or request text. */
export class TransactionMonitor {
  private readonly startedAt = new Date().toISOString();
  private attempts = 0;
  private committed = 0;
  private replayed = 0;
  private refused = 0;
  private unknown = 0;
  private unchanged = 0;
  private postCommitPending = 0;
  private totalMs = 0;
  private maxMs = 0;
  private largestWriteSet = 0;
  observe(result: TransactionResult | {status: 'unchanged' | 'staged'}, elapsedMs: number) {
    this.attempts++;
    this.totalMs += elapsedMs;
    this.maxMs = Math.max(this.maxMs, elapsedMs);
    if (result.status === 'committed') {
      if (result.replayed) this.replayed++; else this.committed++;
      this.largestWriteSet = Math.max(this.largestWriteSet, result.receipt.document.writes.length);
      if (result.receipt.indexState !== 'complete' || result.receipt.syncState === 'pending' || result.receipt.syncState === 'failed') this.postCommitPending++;
    } else if (result.status === 'not-committed') this.refused++;
    else if (result.status === 'outcome-unknown') this.unknown++;
    else if (result.status === 'unchanged') this.unchanged++;
  }
  snapshot(mode: PublicationMode, capabilities: TransactionCapabilities | undefined) {
    return { publicationMode: mode, capabilities: capabilities ?? null, process: {
      startedAt: this.startedAt, attempts: this.attempts, committed: this.committed,
      replayed: this.replayed, refused: this.refused, unknown: this.unknown, unchanged: this.unchanged,
      postCommitPendingObservations: this.postCommitPending, totalMs: this.totalMs,
      maxMs: this.maxMs, largestWriteSet: this.largestWriteSet,
    } };
  }
}
