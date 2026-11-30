/** Remote Git uses isolated local publication, followed by an ordinary non-force push. */
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import simpleGit from 'simple-git';
import { ObjectBackedRepoAdapter } from './ObjectBackedRepoAdapter.js';
import { GitObjectRepository } from './GitObjectRepository.js';
import { withFileLock } from './withFileLock.js';
import type { GitStatus, RepositoryConfig, SyncResult } from '../config/types.js';
export interface GitRepoAdapterConfig {
    publicationMode?: import('../transactions/rollout.js').PublicationMode;
    repoConfig: RepositoryConfig;
    workspacePath: string;
    authorName?: string;
    authorEmail?: string;
}
export interface FileChange {
    path: string;
    content?: string;
    operation: 'create' | 'update' | 'delete';
}
export class GitRepoAdapter extends ObjectBackedRepoAdapter {
    protected readonly backend = 'remote-git';
    protected readonly branch: string;
    protected override readonly automaticCommit: boolean;
    protected override readonly automaticPush: boolean;
    private objects?: GitObjectRepository;
    private initializing?: Promise<void>;
    private lastPull = Date.now();
    constructor(private readonly options: GitRepoAdapterConfig) { super(); this.branch = options.repoConfig.git.branch; this.automaticCommit = options.repoConfig.sync.autoCommit; this.automaticPush = options.repoConfig.sync.autoPush; }
    private authenticatedUrl(): string { const { url, auth } = this.options.repoConfig.git; if (auth.type === 'token' && auth.token) {
        try {
            const parsed = new URL(url);
            parsed.username = auth.token;
            return parsed.toString();
        }
        catch { /* Non-URL remote specifications retain their configured transport. */ }
    } return url; }
    async initialize(): Promise<void> { if (this.objects)
        return; if (this.initializing)
        return this.initializing; this.initializing = this.initializeOnce(); try {
        await this.initializing;
    }
    finally {
        delete this.initializing;
    } }
    private async initializeOnce(): Promise<void> {
        const workspace = this.options.workspacePath;
        await mkdir(dirname(workspace), { recursive: true, mode: 0o700 });
        await withFileLock(workspace + '.initialize.lock', async () => {
            await mkdir(workspace, { recursive: true, mode: 0o700 });
            const git = simpleGit(workspace);
            if (!existsSync(join(workspace, '.git')))
                await git.init();
            const remotes = await git.getRemotes(true);
            if (!remotes.some(remote => remote.name === 'origin'))
                await git.addRemote('origin', this.authenticatedUrl());
            const common = resolve(workspace, (await git.raw(['rev-parse', '--git-common-dir'])).trim());
            const objects = new GitObjectRepository({ repositoryId: this.options.repoConfig.id, gitDirectory: common, commandCwd: workspace, branch: this.branch, backend: 'remote-git', publicationMode: this.publicationMode(), authorName: this.options.authorName ?? 'computable-lab', authorEmail: this.options.authorEmail ?? 'computable-lab@localhost', minimumDurability: this.automaticPush ? 'remote-ack' : 'local-commit' });
            const ref = 'refs/heads/' + this.branch, exists = await git.raw(['rev-parse', '--verify', ref]).then(() => true).catch(() => false);
            let initial: string | undefined;
            if (!exists) {
                const advertised = (await git.raw(['ls-remote', '--heads', 'origin', ref])).trim().split(/\s/)[0];
                if (advertised) {
                    await git.raw(['fetch', '--no-write-fetch-head', '--no-tags', 'origin', ref]);
                    initial = advertised;
                }
                const legacyHead = await git.raw(['rev-parse', '--verify', 'HEAD']).then(value => value.trim()).catch(() => undefined);
                if (!advertised)
                    initial = legacyHead;
                else if (legacyHead && legacyHead !== advertised) {
                    const legacyIsAncestor = await git.raw(['merge-base', '--is-ancestor', legacyHead, advertised]).then(() => true).catch(() => false);
                    if (!legacyIsAncestor) {
                        await git.raw(['merge-base', '--is-ancestor', advertised, legacyHead]);
                        initial = legacyHead;
                    }
                }
            }
            const current = await git.raw(['rev-parse', '--verify', 'HEAD']).then(() => true).catch(() => false);
            if (!current)
                await git.raw(['symbolic-ref', 'HEAD', ref]);
            await objects.initialize(join(this.options.repoConfig.records?.directory ?? 'records', '.gitkeep'), initial);
            this.objects = objects;
        });
    }
    override publicationMode() { return this.options.publicationMode ?? 'enabled'; }
    protected async repository(): Promise<GitObjectRepository> { await this.initialize(); return this.objects!; }
    protected override async readRepository(): Promise<GitObjectRepository> { const repo = await this.repository(), sync = this.options.repoConfig.sync; if (sync.mode !== 'manual' && Date.now() - this.lastPull > (sync.pullIntervalSeconds ?? 60) * 1000) {
        this.lastPull = Date.now();
        await repo.sync(false).catch(() => undefined);
    } return repo; }
    async sync(): Promise<SyncResult> { try {
        await (await this.repository()).sync();
        this.lastPull = Date.now();
        return { success: true, pulledCommits: 0, pushedCommits: 0, status: 'clean' };
    }
    catch (error) {
        return { success: false, error: error instanceof Error ? error.message : String(error), status: 'error' };
    } }
    async getStatus(): Promise<GitStatus> { await this.initialize(); const status = await simpleGit(this.options.workspacePath).status(); return { branch: status.current ?? this.branch, ahead: status.ahead, behind: status.behind, modified: status.modified, staged: status.staged, untracked: status.not_added, isClean: status.isClean() }; }
}
export function createGitRepoAdapter(config: GitRepoAdapterConfig) { return new GitRepoAdapter(config); }
