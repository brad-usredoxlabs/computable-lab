import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RecordStore, RecordEnvelope } from '../../store/types.js';
import { object, token } from '../../revisions/RecordRevisionService.js';
import { durabilitySatisfied, type TransactionResult } from '../../transactions/contract.js';
import { transactionHttpStatus } from '../../transactions/recordOperation.js';

type Committed = Extract<TransactionResult, {status:'committed'}>;
type Actor = {userId?:string|null};

/** One boundary per handler factory. Filesystem APIs retain their explicitly weaker behavior. */
export class RecordAuthoringBoundary {
  private readonly scope = new AsyncLocalStorage<Array<() => void>>();
  constructor(private readonly store: RecordStore) {}

  active(): boolean { return Boolean(this.scope.getStore()); }

  afterCommit(effect: () => void): void {
    const effects = this.scope.getStore();
    if (effects) effects.push(effect);
    else effect();
  }

  wrap<Request extends FastifyRequest, T>(
    operation: string,
    handler: (request: Request, reply: FastifyReply) => Promise<T>,
    actor: (request: FastifyRequest, reply: FastifyReply) => Promise<Actor|null>,
  ) {
    return async (request: Request, reply: FastifyReply): Promise<T> => {
      if (!this.store.transactionRequest) return handler(request, reply);
      const user = await actor(request, reply);
      if (!user) return handler(request, reply);
      const effects: Array<() => void> = [];
      let rejected: T|undefined, published: Committed|undefined, response: T|undefined;
      try {
        // Ordinary HTTP requests remain separate user actions. Native review
        // acceptance supplies its stable review identity through FormDraftService.
        const transaction = await this.store.transactionRequest({
          actorId: user.userId ?? 'service:record-api',
          operationId: 'record-http/' + operation + '/' + randomUUID(),
          input: {body:request.body, params:request.params, query:request.query},
          message: 'Record ' + operation,
        });
        // Material normalization may retrieve ontology data. Prepare it without
        // holding a save transaction, then revalidate against the same committed base.
        const prepared = await this.store.withActor!(transaction.actorId,()=>this.store.prepareRecords!(() => this.scope.run(effects, async () => {
          const value = await handler(request, reply), body = object(value);
          if (body.success === false || body.error || reply.statusCode >= 400) {
            rejected = value;
            throw new Error(String(body.message ?? body.error ?? 'Record operation refused.'));
          }
          return value;
        })));
        const outcome = await this.store.transaction!(transaction, async () => {await prepared.apply();return prepared.value;});
        if (outcome.status === 'unchanged') return outcome.value;
        if (outcome.status === 'not-committed') {
          if (rejected !== undefined) return rejected;
          reply.status(transactionHttpStatus(outcome));
          return {success:false, error:'RECORD_SAVE_FAILED', message:'No changes were published. '+outcome.error.message, transaction:outcome} as T;
        }
        if (outcome.status === 'outcome-unknown') {
          reply.status(503);
          return {success:false, error:'RECORD_RECOVERY_PENDING', message:'The save outcome is not confirmed. Recover the original transaction before retrying.', transaction:outcome} as T;
        }
        if (outcome.status !== 'committed') throw new Error('An HTTP operation cannot independently finish inside another transaction.');
        published = outcome;
        response = outcome.value;
        for (const effect of durabilitySatisfied(outcome.receipt) ? effects : []) {
          try { effect(); }
          catch (error) { console.warn('Post-commit record refresh is pending:', error); }
        }
        const body = object(outcome.value), record = body.record as RecordEnvelope|undefined;
        // Attach the containing commit only when the manifest proves the exact
        // returned content. The record persisted within that commit has no own SHA.
        const committedRecord = record?.meta && outcome.receipt.document.writes.some(write =>
          write.path === record.meta?.path && write.category === 'record' && write.afterContentHash?.slice(0,40) === token(record))
          ? {...record, meta:{...record.meta, gitCommit:outcome.receipt.commit}} : record;
        return {
          ...body,
          ...(committedRecord ? {record:committedRecord} : {}),
          commit:{sha:outcome.receipt.commit, message:transaction.message, timestamp:outcome.receipt.document.recordedAt},
          transaction:{status:'committed', receipt:outcome.receipt, ...(outcome.postCommitError ? {diagnostic:outcome.postCommitError} : {})},
        } as T;
      } catch (error) {
        if(rejected!==undefined)return rejected;
        if (published) return {...object(response), success:true, transaction:{status:'committed', receipt:published.receipt, diagnostic:(error as Error).message}} as T;
        reply.status(503);
        return {success:false, error:'RECORD_SAVE_FAILED', message:(error as Error).message} as T;
      }
    };
  }
}
