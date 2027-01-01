import type { TransactionRequest, TransactionResult, PublishedTransactionReceipt } from '../transactions/contract.js';
import type { RecordEnvelope, RecordStore, RecordStoreWriteHook } from './types.js';
import type { RepoAdapter } from '../repo/types.js';
export type RecordTransactionOutcome<T> = {
    status: 'staged';
    transactionId: string;
    value: T;
} | {
    status: 'unchanged';
    value: T;
} | (TransactionResult & {
    value?: T;
});
export interface RecordChange {
    recordId: string;
    path: string;
    operation: 'upsert' | 'delete';
}
export interface RecordWriteBatch {
    receipt: PublishedTransactionReceipt;
    projectionCommit: string;
    upserts: RecordEnvelope[];
    deletes: string[];
}
export interface RecordTransactionNotification {
    receipt: PublishedTransactionReceipt;
    loadCurrent: () => Promise<RecordWriteBatch>;
}
export interface RecordTransactionStore {
    transaction<T>(request: TransactionRequest, work: (store: RecordStore) => Promise<T>): Promise<RecordTransactionOutcome<T>>;
    withCommittedSnapshot<T>(read: (store: RecordStore) => Promise<T>): Promise<T>;
    recoverTransaction(request: TransactionRequest): Promise<TransactionResult>;
    replayPendingIndexes(): Promise<number>;
}
export type Mutation = 'create' | 'update' | 'delete';
export interface TransactionStoreFactory {
    create(repo: RepoAdapter, hooks: RecordStoreWriteHook, staging: boolean, seedReader?: (path: string) => string): RecordStore;
    hook(): RecordStoreWriteHook | undefined;
    serviceActor: string;
    deleteError?(record: RecordEnvelope): string | undefined;
}
