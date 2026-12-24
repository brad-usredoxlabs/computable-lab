/** A pinned, in-memory file overlay. No staging operation reaches repository mutation APIs. */
import { createHash } from 'node:crypto';
import type { CommittedReadSnapshot, TransactionPlan, TransactionWrite } from '../transactions/contract.js';
import type { RepoAdapter, RepoFile, ListFilesOptions, CreateFileOptions, UpdateFileOptions, DeleteFileOptions, FileOperationResult } from '../repo/types.js';
import { relativeRepoPathSchema, TransactionContractError } from '../transactions/contract.js';
const hash = (content: string) => createHash('sha256').update(content, 'utf8').digest('hex');
export class TransactionRepository implements RepoAdapter {
    readonly rawPaths = new Set<string>();
    readonly staged = new Map<string, string | null>();
    readonly reads = new Map<string, TransactionPlan['reads'][number]>();
    private writable = true;
    constructor(readonly backing: RepoAdapter, readonly snapshot: CommittedReadSnapshot, readonly onStage: () => void = () => { }) { }
    /** Raw artifacts join the same publication, but cannot bypass record validation. */
    files(): RepoAdapter {
        const check = (path: string) => {
            relativeRepoPathSchema.parse(path);
            if (/\.ya?ml$/i.test(path) || path.startsWith('.computable/'))
                throw new TransactionContractError('invalid-plan', 'Use the record store for YAML records; reserved transaction metadata cannot be supplied.');
            this.rawPaths.add(path);
        };
        const checked=async(result:Promise<FileOperationResult>)=>{const value=await result;if(!value.success)throw new TransactionContractError('conflict',value.error??'Repository artifact mutation failed.');return value;};
        return {
            getFile: path => this.getFile(path), fileExists: path => this.fileExists(path), listFiles: options => this.listFiles(options),
            getHistory: () => this.getHistory(),
            createFile: options => { check(options.path); return checked(this.createFile(options)); },
            updateFile: options => { check(options.path); return checked(this.updateFile(options)); },
            deleteFile: options => { check(options.path); return checked(this.deleteFile(options)); },
        };
    }
    /** Only the scoped host can replace the pinned working set. Never exposed by files(). */
    stageProvisionalScope(scopeHash:string,content:string):void {
        this.assertWritable();
        const path='.computable/provisional/'+scopeHash+'.json';
        if (!/^[a-f0-9]{64}$/.test(scopeHash) || !this.reads.has(path) || this.staged.has(path))
            throw new TransactionContractError('conflict','Read the current provisional scope before staging.');
        this.rawPaths.add(path);
        this.staged.set(path,content);
        this.onStage();
    }
    async stageResult(path:string,content:string):Promise<void> {
        this.assertWritable();
        if (!/^\.computable\/operation-results\/TXN-[A-F0-9]+\.json$/.test(path) || await this.getFile(path))
            throw new TransactionContractError('conflict','Operation results must be created once under their transaction identity.');
        this.rawPaths.add(path); this.staged.set(path,content); this.onStage();
    }
    close() { this.writable = false; }
    private assertWritable() {
        if (!this.writable)
            throw new TransactionContractError('conflict', 'The record transaction has finished; its staged store cannot be reused.');
    }
    async getFile(path: string): Promise<RepoFile | null> {
        relativeRepoPathSchema.parse(path);
        if (this.staged.has(path)) {
            const content = this.staged.get(path);
            return content === null ? null : { path, content: content!, sha: hash(content!).slice(0, 40), size: Buffer.byteLength(content!, 'utf8'), encoding: 'utf-8' };
        }
        const file = await this.backing.getFile(path, this.snapshot);
        this.reads.set(path, { kind: 'file', key: path, expected: file ? { state: 'present', version: { kind: 'git-blob', value: file.blobSha! } } : { state: 'absent' } });
        return file;
    }
    async fileExists(path: string) { return (await this.getFile(path)) !== null; }
    async getVerifiedCommit(path: string) { return this.staged.has(path) || !await this.getFile(path) ? undefined : this.backing.getVerifiedCommit?.(path, this.snapshot); }
    async listFiles(options: ListFilesOptions) {
        const paths = new Set(await this.backing.listFiles(options, this.snapshot));
        const directory = options.directory.replace(/\/+$/, '');
        const prefix = directory && directory !== '.' ? directory + '/' : '';
        for (const [path, content] of this.staged) {
            const relative = path.slice(prefix.length), name = relative.split('/').at(-1)!;
            const pattern = options.pattern;
            if (!path.startsWith(prefix) || (!options.recursive && relative.includes('/')) || (pattern && !(pattern.startsWith('*.') ? name.endsWith(pattern.slice(1)) : pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern)))
                continue;
            if (content === null)
                paths.delete(path);
            else
                paths.add(path);
        }
        return [...paths].sort();
    }
    private stage(path: string, content: string | null) {
        this.assertWritable();
        relativeRepoPathSchema.parse(path);
        if (path.startsWith('.computable/'))
            throw new TransactionContractError('forbidden', 'Record mutations cannot write transaction metadata.');
        this.staged.set(path, content);
        this.onStage();
    }
    async createFile(options: CreateFileOptions): Promise<FileOperationResult> {
        this.assertWritable();
        if (await this.getFile(options.path))
            return { success: false, error: 'File already exists: ' + options.path };
        this.stage(options.path, options.content);
        return { success: true };
    }
    async updateFile(options: UpdateFileOptions): Promise<FileOperationResult> {
        this.assertWritable();
        const old = await this.getFile(options.path);
        if (!old || old.sha !== options.sha)
            return { success: false, error: 'File version changed: ' + options.path };
        this.stage(options.path, options.content);
        return { success: true };
    }
    async deleteFile(options: DeleteFileOptions): Promise<FileOperationResult> {
        this.assertWritable();
        const old = await this.getFile(options.path);
        if (!old || old.sha !== options.sha)
            return { success: false, error: 'File version changed: ' + options.path };
        this.stage(options.path, null);
        return { success: true };
    }
    async commitFiles(options: {
        files: Array<{
            path: string;
            content?: string;
            operation: 'create' | 'update' | 'delete';
        }>;
    }): Promise<FileOperationResult> {
        this.assertWritable();
        for (const file of options.files)
            this.stage(file.path, file.operation === 'delete' ? null : file.content ?? '');
        return { success: true };
    }
    async getHistory() { return []; }
    async writes(): Promise<TransactionWrite[]> {
        const result: TransactionWrite[] = [];
        for (const [path, content] of this.staged) {
            const before = await this.backing.getFile(path, this.snapshot);
            if ((content === null && !before) || (before && content === before.content))
                continue;
            const expected = before ? { state: 'present' as const, version: { kind: 'git-blob' as const, value: before.blobSha! } } : { state: 'absent' as const };
            if (content === null)
                result.push({ operation: 'delete', category: 'record', path, expected: expected as Extract<TransactionWrite, {
                        operation: 'delete';
                    }>['expected'] });
            else if (before)
                result.push({ operation: 'update', category: 'record', path, content, expected: expected as Extract<TransactionWrite, {
                        operation: 'update';
                    }>['expected'] });
            else
                result.push({ operation: 'create', category: 'record', path, content, expected: { state: 'absent' } });
        }
        return result;
    }
}
