/** The bare reference is authoritative. The compatibility worktree is never reset. */
import { mkdir, realpath } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import simpleGit from 'simple-git';
import { ObjectBackedRepoAdapter } from './ObjectBackedRepoAdapter.js';
import { GitObjectRepository, gitCommand } from './GitObjectRepository.js';
import { withFileLock } from './withFileLock.js';
import type { GitStatus, SyncResult } from '../config/types.js';
export interface EmbeddedGitRepoAdapterConfig {
    publicationMode?: import('../transactions/rollout.js').PublicationMode;
    repoId: string;
    dataDir: string;
    branch?: string;
    recordsDir?: string;
    authorName?: string;
    authorEmail?: string;
}
export class EmbeddedGitRepoAdapter extends ObjectBackedRepoAdapter {
    readonly mode = 'embedded-git';
    protected readonly backend = 'embedded-git';
    protected readonly branch: string;
    readonly bareRepoPath: string;
    readonly worktreePath: string;
    private objects?: GitObjectRepository;
    private initializing?: Promise<void>;
    constructor(private readonly config: EmbeddedGitRepoAdapterConfig) {
        super();
        this.branch = config.branch ?? 'main';
        this.bareRepoPath = join(config.dataDir, 'repos', config.repoId + '.git');
        this.worktreePath = join(config.dataDir, 'worktrees', config.repoId);
    }
    async initialize(): Promise<void> {
        if (this.objects)
            return;
        if (this.initializing)
            return this.initializing;
        this.initializing = this.initializeOnce();
        try {
            await this.initializing;
        }
        finally {
            delete this.initializing;
        }
    }
    private async initializeOnce(): Promise<void> {
        await mkdir(dirname(this.bareRepoPath), { recursive: true, mode: 0o700 });
        await mkdir(dirname(this.worktreePath), { recursive: true, mode: 0o700 });
        await withFileLock(this.bareRepoPath + '.initialize.lock', async () => {
            if (!existsSync(join(this.bareRepoPath, 'HEAD')))
                await simpleGit().raw(['init', '--bare', '--initial-branch', this.branch, this.bareRepoPath]);
            const directory = await realpath(this.bareRepoPath), ref = 'refs/heads/' + this.branch;
            // Preserve any unpushed commits left by the legacy adapter. Never stage dirty files.
            if (this.publicationMode() === 'enabled' && existsSync(join(this.worktreePath, '.git'))) {
                const legacy = simpleGit(this.worktreePath), local = await legacy.raw(['rev-parse', '--verify', ref]).then(value => value.trim()).catch(() => undefined);
                const bare = await gitCommand(directory, ['rev-parse', '--verify', ref]).then(value => value.toString().trim()).catch(() => undefined);
                if (local && local !== bare) {
                    let bareAlreadyContainsLocal = false;
                    if (bare)
                        bareAlreadyContainsLocal = await gitCommand(directory, ['merge-base', '--is-ancestor', local, bare]).then(() => true).catch(() => false);
                    if (!bareAlreadyContainsLocal) {
                        if (bare)
                            await legacy.raw(['merge-base', '--is-ancestor', bare, local]);
                        await withFileLock(join(directory, 'computable-publication.lock'), () => legacy.raw(['-c', 'core.fsync=all', 'push', '--no-verify', directory, `${local}:${ref}`]));
                    }
                }
            }
            const objects = new GitObjectRepository({ repositoryId: this.config.repoId, gitDirectory: directory, branch: this.branch, backend: 'embedded-git', publicationMode: this.publicationMode(), authorName: this.config.authorName ?? 'computable-lab', authorEmail: this.config.authorEmail ?? 'computable-lab@localhost' });
            await objects.initialize(join(this.config.recordsDir ?? 'records', '.gitkeep'));
            if (!existsSync(this.worktreePath))
                await simpleGit().clone(this.bareRepoPath, this.worktreePath, ['--branch', this.branch]);
            else if (!existsSync(join(this.worktreePath, '.git'))) {
                const view = simpleGit(this.worktreePath);
                await view.init();
                await view.addRemote('origin', this.bareRepoPath);
            }
            this.objects = objects;
        });
    }
    override publicationMode() { return this.config.publicationMode ?? 'enabled'; }
    protected async repository(): Promise<GitObjectRepository> { await this.initialize(); return this.objects!; }
    async getStatus(): Promise<GitStatus> { await this.initialize(); const status = await simpleGit(this.worktreePath).status(); return { branch: status.current ?? this.branch, ahead: status.ahead, behind: status.behind, modified: status.modified, staged: status.staged, untracked: status.not_added, isClean: status.isClean() }; }
    async sync(): Promise<SyncResult> { await this.initialize(); return { success: true, pulledCommits: 0, pushedCommits: 0, status: 'clean' }; }
}
export function createEmbeddedGitRepoAdapter(config: EmbeddedGitRepoAdapterConfig) { return new EmbeddedGitRepoAdapter(config); }
