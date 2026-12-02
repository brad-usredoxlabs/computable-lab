import type {ResolvedCitationReference} from '../retrieval/types.js';
import {AsyncLocalStorage} from 'node:async_hooks';
import type {RecordStore} from '../store/types.js';
import type {TransactionRequest, TransactionResult} from '../transactions/contract.js';

export interface SourcePin {
  kind: 'record'; type: string; id: string;
  revisionRef: {kind:'record';type:'record-revision';id:string}; contentHash: string;
}
export interface NativeActionLinkage {schemaVersion:1;requestRefs:SourcePin[];actionIds:string[]}
/** Only trusted server owners create this scope. Transport/model fields cannot install it. */
export interface ActionContext {
  actor: string;
  actionId: string;
  requestIds: string[];
  ancestors: string[];
  linkage(): NativeActionLinkage | undefined;
  retrievals?():ResolvedCitationReference[];
  rememberRetrievals?(refs:ResolvedCitationReference[]):Promise<void>;
  stage(request: TransactionRequest): Promise<void>;
  settle(request: TransactionRequest, outcome: TransactionResult): Promise<void>;
}
const actions = new AsyncLocalStorage<ActionContext | undefined>();
const nativeLinkages = new AsyncLocalStorage<{value:NativeActionLinkage|undefined}>();
const userDecisions = new AsyncLocalStorage<{actor:string;draftId:string;revision:number;reviewHash:string}>();
const uncertainOutcomes = new WeakMap<object,string>();
export const currentAction = () => actions.getStore();
export const withAction = <T>(context:ActionContext, work:()=>Promise<T>) => actions.run(context,work);
export const withoutAction = <T>(work:()=>Promise<T>) => actions.run(undefined,work);
export const nativeActionLinkage = () => {const frozen=nativeLinkages.getStore();return frozen?frozen.value:currentAction()?.linkage();};
export const withNativeLinkage = <T>(value:NativeActionLinkage|undefined,work:()=>Promise<T>) => nativeLinkages.run({value},work);
export function withUserDecision<T>(actor:string,review:unknown,work:()=>Promise<T>) {
  if(!review||typeof review!=='object')return work();
  const value=review as Record<string,unknown>;
  if(typeof value.draftId!=='string'||typeof value.revision!=='number'||typeof value.reviewHash!=='string')return work();
  return userDecisions.run({actor,draftId:value.draftId,revision:value.revision,reviewHash:value.reviewHash},work);
}
export const currentUserDecision = () => userDecisions.getStore();
export function markActionOutcomeUnknown<T extends Error>(error:T,operationId:string):T {uncertainOutcomes.set(error,operationId);return error;}
export const actionOutcomeUnknown = (error:unknown) => error&&typeof error==='object'?uncertainOutcomes.get(error):undefined;
export function assertActionActor(actor?:string) {
  const context=currentAction();
  if (context && actor && actor!==context.actor) throw Object.assign(new Error('The provenance actor cannot change within an action.'),{status:403});
}
export async function stageActionTransaction(store:RecordStore,request:TransactionRequest) {
  assertActionActor(request.actorId);
  if (!store.activeTransaction?.()) throw new Error('Action provenance must join an active native transaction.');
  await currentAction()?.stage(request);
}
export async function settleActionTransaction(request:TransactionRequest,outcome:TransactionResult) {
  assertActionActor(request.actorId); await currentAction()?.settle(request,outcome);
}
