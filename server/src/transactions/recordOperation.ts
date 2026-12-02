import { randomUUID } from 'node:crypto';
import type { RepoAdapter } from '../repo/types.js';
import type { RecordStore } from '../store/types.js';
import { contentHash } from '../revisions/RecordRevisionService.js';
import { TransactionContractError, transactionRequestSchema, transactionId, durabilitySatisfied, type TransactionRequest, type TransactionResult, type PublishedTransactionReceipt } from './contract.js';
import {assertActionActor, currentAction, stageActionTransaction, settleActionTransaction} from '../provenance/ActionContext.js';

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

export const operationResultPath = (request:TransactionRequest) => '.computable/operation-results/'+transactionId(request)+'.json';
export class RecordDecisionError extends Error {
  readonly status:number;
  readonly statusCode:number;
  constructor(readonly transaction:TransactionResult) {
    super(transaction.status === 'not-committed' ? 'No changes were published. '+transaction.error.message
      : transaction.status === 'committed' ? 'Changes are saved; required follow-up is pending. Recover the same operation.'
      : 'The save outcome is uncertain. Recover the same operation before retrying.');
    this.status = this.statusCode = transaction.status === 'not-committed' ? transactionHttpStatus(transaction) : 503;
  }
}
export const committedDecision = (error:unknown):boolean => {
  const status = (error as {transaction?:{status?:string}})?.transaction?.status;
  return status === 'committed' || status === 'outcome-unknown';
};

class DecisionRefused extends Error {constructor(readonly value:unknown){super('The application returned a refused decision.');}}

/** Deterministic persistence only. Retrieval, inference and device execution stay outside. */
export async function recordDecision<T>(store:RecordStore, operation:Omit<RecordOperation,'operationId'|'actorId'> & {operationId?:string;actorId?:string;onCommitted?:(receipt:PublishedTransactionReceipt)=>void}, work:()=>Promise<T>):Promise<T> {
  assertActionActor(operation.actorId ?? store.activeTransaction?.()?.actorId ?? store.operationActor?.());
  if(store.preparingRecords?.()){
    // Compiler staging is already unpublished and has no transaction capability.
    if(!store.transactionRequest)return work();
    try{return await store.preparationDecision!(async()=>{
      if(operation.actorId&&operation.actorId!==store.operationActor?.())throw new TransactionContractError('conflict','A prepared decision cannot change the accepting actor.');
      const value=await work();
      if(value&&typeof value==='object'&&(value as {ok?:boolean}).ok===false)throw new DecisionRefused(value);
      if(value&&typeof value==='object'&&(value as {success?:boolean}).success===false)throw new Error('The prepared decision was refused.');
      return value;
    });}catch(error){if(error instanceof DecisionRefused)return error.value as T;throw error;}
  }
  const active = store.activeTransaction?.();
  if (active) {
    try {
      const joined=await store.transaction!(operation.actorId&&operation.actorId!==active.actorId?{...active,actorId:operation.actorId}:active,async()=>{
        const value=await work();
        if(value&&typeof value==='object'&&(value as {ok?:boolean}).ok===false)throw new DecisionRefused(value);
        if(value&&typeof value==='object'&&(value as {success?:boolean}).success===false)throw new Error('The nested decision was refused.');
        return value;
      });
      if(joined.status!=='staged'&&joined.status!=='unchanged')throw new RecordDecisionError(joined);
      return joined.value;
    } catch(error) {if(error instanceof DecisionRefused)return error.value as T;throw error;}
  }
  // Existing filesystem APIs remain explicitly weaker; native acceptance still
  // requires Git. A compiler's isolated staging store also publishes nothing.
  if (!store.transactionRequest) return work();
  const request = await store.transactionRequest({ ...operation, actorId:operation.actorId ?? store.operationActor?.() ?? currentAction()?.actor ?? store.serviceIdentity?.() ?? 'service:application', operationId:operation.operationId ?? 'decision/'+randomUUID() });
  let preparationError:unknown;
  const run = request.actorId===store.serviceIdentity?.()?store.serviceTransaction!.bind(store):store.transaction!.bind(store);
  const outcome = await run(request,async()=>{
    try {
      const value = await work();
      if(value&&typeof value==='object'&&(value as {ok?:boolean}).ok===false)throw new DecisionRefused(value);
      if (value && typeof value === 'object' && (value as {success?:boolean}).success === false)
        throw new Error('The application decision was refused.');
      if (store.hasTransactionWrites?.()) {
        if(currentAction())await stageActionTransaction(store,request);
        await store.stageTransactionValue!(request,value);
      }
      return value;
    } catch (error) { preparationError = error; throw error; }
  });
  if(currentAction()&&outcome.status!=='staged'&&outcome.status!=='unchanged') {
    try {await settleActionTransaction(request,outcome);}
    catch(error) {if(outcome.status==='committed'||outcome.status==='outcome-unknown')throw new RecordDecisionError(outcome);throw error;}
  }
  if (outcome.status === 'unchanged' || outcome.status === 'staged') return outcome.value;
  if (outcome.status !== 'committed') {
    if(outcome.status==='not-committed'&&preparationError instanceof DecisionRefused)return preparationError.value as T;
    if (outcome.status === 'not-committed' && preparationError instanceof Error && !(preparationError instanceof TransactionContractError)) throw Object.assign(preparationError,{transaction:outcome});
    throw new RecordDecisionError(outcome);
  }
  try { operation.onCommitted?.(outcome.receipt); } catch { throw new RecordDecisionError(outcome); }
  if (!durabilitySatisfied(outcome.receipt)) throw new RecordDecisionError(outcome);
  // Replayed transactions never execute the scientific callback. Their result
  // is proven by the create-only result file in the same committed manifest.
  try { return await store.transactionValue!(request,outcome.receipt) as T; } catch { throw new RecordDecisionError(outcome); }
}

export function recordRepository(ctx:RecordOperationContext):RepoAdapter {
  const repo = ctx.store.transactionRepository?.() ?? ctx.repoAdapter;
  if (!repo) throw new Error('A repository is required for this artifact.');
  return repo;
}

/** External execution is a separate milestone, never part of record staging. */
export function assertExternalWork(store:RecordStore, name:string):void {
  if(store.activeTransaction?.())throw new TransactionContractError('forbidden',name+' cannot run inside a record transaction. Commit the queued milestone first.');
}

/** Receipt lookup for workflows that must recover before doing external work or chunk dispatch. */
export async function recoverRecordDecision<T>(store:RecordStore,operation:Parameters<typeof recordDecision>[1] & {operationId:string}):Promise<{found:false}|{found:true;value:T}> {
  if(!store.transactionRequest||store.activeTransaction?.()||store.preparingRecords?.())return {found:false};
  const request=await store.transactionRequest({...operation,actorId:operation.actorId??store.operationActor?.()??currentAction()?.actor??store.serviceIdentity?.()??'service:application'});
  const existing=await store.findTransaction!(request);
  if(!existing)return {found:false};
  if(existing.status!=='committed'||!durabilitySatisfied(existing.receipt))throw new RecordDecisionError(existing);
  try { operation.onCommitted?.(existing.receipt);return {found:true,value:await store.transactionValue!(request,existing.receipt) as T}; }
  catch { throw new RecordDecisionError(existing); }
}

/** Prepare through the existing record validator over a disposable overlay, then publish a short verified unit. */
export async function prepareRecordDecision<T>(store:RecordStore,operation:Parameters<typeof recordDecision>[1],prepare:(store:RecordStore)=>Promise<T>):Promise<T> {
  if(store.preparingRecords?.())return recordDecision(store,operation,()=>prepare(store));
  assertExternalWork(store,'External preparation');
  if(!store.transactionRequest)return prepare(store);
  const identified={...operation,operationId:operation.operationId??'prepared/'+randomUUID()};
  const request=await store.transactionRequest({...identified,actorId:operation.actorId??store.operationActor?.()??currentAction()?.actor??store.serviceIdentity?.()??'service:application'});
  const existing=await store.findTransaction!(request);
  if(existing){
    if(existing.status!=='committed'||!durabilitySatisfied(existing.receipt))throw new RecordDecisionError(existing);
    operation.onCommitted?.(existing.receipt);
    try { return await store.transactionValue!(request,existing.receipt) as T; } catch { throw new RecordDecisionError(existing); }
  }
  try {
    const plan=await store.withActor!(request.actorId,()=>store.prepareRecords!(prepare));
    return recordDecision(store,identified,async()=>{await plan.apply();return plan.value;});
  }catch(error){if(error instanceof DecisionRefused)return error.value as T;throw error;}
}

export function assertDispatchReady(store:RecordStore,name:string):void {
  assertExternalWork(store,name);
  if(store.preparingRecords?.())throw new TransactionContractError('forbidden',name+' requires a committed queued milestone before dispatch.');
}

/** Explicit resumable chunks; records within a chunk publish together. */
export async function recordChunks<T,R>(store:RecordStore,operation:Omit<Parameters<typeof recordDecision>[1],'operationId'> & {operationId:string},items:readonly T[],apply:(items:readonly T[])=>Promise<R>,size=32):Promise<R[]> {
  if(!Number.isInteger(size)||size<1||size>64)throw new Error('Record chunk size must be between 1 and 64.');
  const results:R[]=[];
  for(let offset=0;offset<items.length;offset+=size){
    const chunk=items.slice(offset,offset+size);
    const identity=chunk.map(item=>{if(!item||typeof item!=='object'||!('envelope' in item))return item;const copy=structuredClone(item) as any;if(copy.envelope?.meta)delete copy.envelope.meta.gitCommit;return copy;});
    const operationId=operation.operationId+'/'+contentHash(identity);
    try{results.push(await recordDecision(store,{...operation,operationId,input:{input:operation.input,chunk:identity}},()=>apply(chunk)));}
    catch(error){const failure=error instanceof Error?error:new Error(String(error));failure.message='Migration stopped after '+results.length+' committed chunk(s). '+failure.message;throw Object.assign(failure,{completedChunks:results.length,completedResults:results});}
  }
  return results;
}

/** Background checkpoints may race with other repository publications. Retry
 * only a known, rolled-back conflict, re-running the owner's source/version
 * checks. This does not retry committed/uncertain outcomes or execute engines. */
export async function retryRecordDecision<T>(store:RecordStore,operation:Parameters<typeof recordDecision>[1],work:()=>Promise<T>,maxAttempts=8):Promise<T>{
 if(store.activeTransaction?.()||store.preparingRecords?.())return recordDecision(store,operation,work);
 const stable={...operation,operationId:operation.operationId??'checkpoint/'+randomUUID()};
 for(let attempt=0;;attempt++)try{return await recordDecision(store,stable,work)}catch(error){
  if(!(error instanceof RecordDecisionError)||error.transaction.status!=='not-committed'||error.transaction.error.code!=='conflict'||attempt+1>=maxAttempts)throw error;
 }
}
