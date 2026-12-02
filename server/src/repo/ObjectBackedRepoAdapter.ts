import type { CommittedReadSnapshot, TransactionIdentity, TransactionPlan } from '../transactions/contract.js';
import { GitObjectRepository } from './GitObjectRepository.js';
import type { CommitInfo, CreateFileOptions, DeleteFileOptions, FileOperationResult, HistoryOptions, ListFilesOptions, RepoAdapter, TransactionPublicationChecks, UpdateFileOptions } from './types.js';
/** Compatibility file APIs share publication coordination with explicit transactions. */
export abstract class ObjectBackedRepoAdapter implements RepoAdapter {
    protected abstract repository(): Promise<GitObjectRepository>;
    protected abstract readonly backend: 'embedded-git' | 'remote-git';
    protected abstract readonly branch: string;
    protected readonly automaticCommit: boolean = true;
    protected readonly automaticPush: boolean = false;
    protected readRepository() { return this.repository(); }
    transactionCapabilities() {
        return { version: 1 as const, backend: this.backend, atomicPublication: true, snapshotReads: true, compareAndSwap: true, crossProcessCoordination: true, durableReceipts: true, durabilities: this.backend === 'embedded-git' ? ['embedded-bare' as const] : this.automaticPush ? ['remote-ack' as const] : ['local-commit' as const, 'remote-ack' as const] };
    }
    publicationMode(): import('../transactions/rollout.js').PublicationMode { return 'enabled'; }
    get standaloneWritesEnabled(): boolean { return this.automaticCommit; }
    async captureSnapshot() { return (await this.repository()).captureSnapshot(); }
    async publish(plan: TransactionPlan, checks?: TransactionPublicationChecks) { return (await this.repository()).publish(plan, checks); }
    async resumeTransaction(identity:TransactionIdentity){return (await this.repository()).resumeTransaction(identity);}
    async lookupReceipt(identity: TransactionIdentity) { return (await this.repository()).lookupReceipt(identity); }
    async getFileHeader(path:string,snapshot?:CommittedReadSnapshot) {return (await this.readRepository()).getFileHeader(path,snapshot);}
    async getFile(path: string, snapshot?: CommittedReadSnapshot) { return (await this.readRepository()).getFile(path, snapshot); }
    async getFileBytes(path: string, snapshot?: CommittedReadSnapshot) { return (await this.readRepository()).getFileBytes(path, snapshot); }
    async fileExists(path: string) { return (await this.getFile(path)) !== null; }
    async listFiles(options: ListFilesOptions, snapshot?: CommittedReadSnapshot) { return (await this.readRepository()).listFiles(options, snapshot); }
    async isAncestorCommit(commit: string, snapshot?: CommittedReadSnapshot) { return (await this.repository()).isAncestorCommit(commit,snapshot); }
    async getVerifiedCommit(path: string, snapshot?: CommittedReadSnapshot) { return (await this.repository()).getVerifiedCommit(path,snapshot); }
    async getHistory(options: HistoryOptions): Promise<CommitInfo[]> { return (await this.repository()).getHistory(options); }
    private writable(branch?: string): FileOperationResult | undefined {
        if (branch && branch !== this.branch)
            return { success: false, error: 'The requested branch differs from the configured repository.' };
        if (!this.automaticCommit)
            return { success: false, error: 'Committed file writes require autoCommit; use an explicit transaction or explicit commitFiles operation.' };
        return undefined;
    }
    async createFile(options: CreateFileOptions): Promise<FileOperationResult> {
        return this.writable(options.branch) ?? (await this.repository()).commitFiles([{ operation: 'create', path: options.path, content: options.content }], options.message, this.automaticPush, true, options.author, options.email);
    }
    async updateFile(options: UpdateFileOptions): Promise<FileOperationResult> {
        return this.writable(options.branch) ?? (await this.repository()).commitFiles([{ operation: 'update', path: options.path, content: options.content, expectedSha: options.sha }], options.message, this.automaticPush, true, options.author, options.email);
    }
    async deleteFile(options: DeleteFileOptions): Promise<FileOperationResult> {
        return this.writable(options.branch) ?? (await this.repository()).commitFiles([{ operation: 'delete', path: options.path, expectedSha: options.sha }], options.message, this.automaticPush, true);
    }
    async commitFiles(options: {
        files: Array<{
            path: string;
            content?: string;
            operation: 'create' | 'update' | 'delete';
        }>;
        message: string;
        push?: boolean;
    }): Promise<FileOperationResult> {
        if (!options.files.length && options.message.trim())
            return { success: false, error: 'Supply an explicit file change set; implicit shared-index commits are unsupported.' };
        return (await this.repository()).commitFiles(options.files, options.message, options.push ?? this.automaticPush);
    }
}
