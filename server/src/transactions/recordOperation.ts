import type { RepoAdapter } from '../repo/types.js';
import type { RecordStore } from '../store/types.js';
import { contentHash } from '../revisions/RecordRevisionService.js';
import { TransactionContractError, transactionRequestSchema, type TransactionRequest, type TransactionResult } from './contract.js';

export interface RecordOperation {
  actorId: string;
  operationId: string;
  input: unknown;
  message: string;
}
export interface RecordOperationContext { store: RecordStore; repoAdapter?: RepoAdapter }
/** Trusted entry points choose one operation; backend configuration chooses durability. */
export async function recordOperationRequest(ctx: RecordOperationContext, operation: RecordOperation): Promise<TransactionRequest> {
  if (ctx.store.transactionRequest) return ctx.store.transactionRequest(operation);
  const caps = ctx.repoAdapter?.transactionCapabilities?.();
  if (!caps?.atomicPublication || !ctx.repoAdapter?.captureSnapshot || !ctx.store.transaction)
    throw new TransactionContractError('unsupported', 'This save requires a transactional Git repository. The filesystem backend cannot publish it atomically.');
  const snapshot = await ctx.repoAdapter.captureSnapshot();
  const durability = caps.durabilities.includes('embedded-bare') ? 'embedded-bare' : caps.durabilities.includes('local-commit') ? 'local-commit' : 'remote-ack';
  return transactionRequestSchema.parse({ version: 1, repositoryId: snapshot.repositoryId, actorId: operation.actorId,
    operationId: operation.operationId, requestFingerprint: contentHash({ input: operation.input, durability }),
    message: operation.message, durability, nesting: 'join',
    limits: { maxRecords: 1000, maxFiles: 1500, maxBytes: 32 * 1024 * 1024, maxDurationMs: 60000 } });
}
export function transactionHttpStatus(result: Extract<TransactionResult, {status:'not-committed'}>): number {
  return result.error.code === 'conflict' ? 409 : result.error.code === 'forbidden' ? 403 : result.error.code === 'limit' ? 413 : ['storage','unsupported'].includes(result.error.code) ? 503 : 422;
}
