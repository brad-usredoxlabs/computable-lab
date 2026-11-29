/** Crash-recoverable CAS for Git's files reference backend.
 * A durable private inode is hard-linked into Git's exclusive .lock pathname.
 * Its inode proves ownership after a crash; an unrelated Git lock is never removed.
 */
import { randomUUID } from 'node:crypto';
import { readFile, open, lstat, link, rename, unlink, mkdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { z } from 'zod';
import { gitOidSchema, relativeRepoPathSchema, TransactionContractError } from '../transactions/contract.js';
const journalName = 'computable-publication.json';
const journalSchema = z.object({ version: z.literal(1), nonce: z.string().uuid(), ref: relativeRepoPathSchema.refine(value => value.startsWith('refs/heads/')), temporary: z.string().regex(/^computable-ref-[a-f0-9-]+\.tmp$/), pid: z.number().int().positive(), ownerStart: z.string().min(1), commit: gitOidSchema }).strict();
type Journal = z.infer<typeof journalSchema>;
export type ReferencePhase = 'ref-locked' | 'ref-renamed';
export class ReferenceDurabilityUnknownError extends Error {
}
export class ReferenceRecoveryPendingError extends Error {
}
async function missing<T>(work: () => Promise<T>): Promise<T | undefined> { try {
    return await work();
}
catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return undefined;
    throw error;
} }
async function syncDirectory(path: string) { const handle = await open(path, 'r'); try {
    await handle.sync();
}
finally {
    await handle.close();
} }
async function syncReferenceDirectories(directory: string, reference: string) { const root = resolve(directory); let current = resolve(dirname(reference)); while (current === root || current.startsWith(root + '/')) {
    await syncDirectory(current);
    if (current === root)
        return;
    current = dirname(current);
} throw new Error('Reference directory escaped its repository.'); }
async function writeSynced(path: string, content: string) { const handle = await open(path, 'wx', 0o600); try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
}
finally {
    await handle.close();
} }
async function processIdentity(pid: number): Promise<string | undefined> {
    const status = await missing(() => readFile(`/proc/${pid}/stat`, 'utf8'));
    if (!status)
        return undefined;
    const fields = status.slice(status.lastIndexOf(')') + 2).split(' ');
    if (fields[0] === 'Z')
        return undefined;
    const boot = (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim();
    return boot + ':' + fields[19];
}
async function sameInode(first: string, second: string): Promise<boolean> { const a = await missing(() => lstat(first, { bigint: true })), b = await missing(() => lstat(second, { bigint: true })); return Boolean(a && b && a.isFile() && b.isFile() && a.ino === b.ino && a.dev === b.dev); }
/** Must run under the common publication flock. A live owner fails closed. */
export async function recoverGitReference(directory: string, ownNonce?: string): Promise<void> {
    const path = join(directory, journalName), raw = await missing(() => readFile(path, 'utf8'));
    if (!raw)
        return;
    const journal = journalSchema.parse(JSON.parse(raw));
    if (journal.nonce !== ownNonce && await processIdentity(journal.pid) === journal.ownerStart)
        throw new Error('A publication owner is still active; its reference lock cannot be recovered.');
    const temporary = join(directory, journal.temporary), reference = join(directory, journal.ref), lock = reference + '.lock';
    // Only the private hard link can establish ownership. Preserve all foreign locks.
    if (await sameInode(lock, temporary))
        await unlink(lock);
    // This also finishes durability when rename succeeded but its acknowledgement died.
    await syncReferenceDirectories(directory, reference);
    await missing(() => unlink(temporary));
    await unlink(path);
    await syncDirectory(directory);
}
export async function compareAndSwapGitReference(options: {
    directory: string;
    ref: string;
    commit: string;
    expected: string | null;
    current: () => Promise<string | null>;
    onPhase?: (phase: ReferencePhase) => Promise<void>;
}): Promise<void> {
    const { directory, ref, commit, expected } = options;
    relativeRepoPathSchema.parse(ref);
    gitOidSchema.parse(commit);
    if (expected)
        gitOidSchema.parse(expected);
    const nonce = randomUUID(), temporary = 'computable-ref-' + nonce + '.tmp', candidate = join(directory, temporary), journalPath = join(directory, journalName), nextJournal = join(directory, 'computable-journal-' + nonce + '.tmp'), reference = join(directory, ref), lock = reference + '.lock';
    let journalRecorded = false, renameAttempted = false, originalError: unknown;
    try {
        await mkdir(dirname(reference), { recursive: true });
        await writeSynced(candidate, commit + '\n');
        await syncDirectory(directory);
        const ownerStart = await processIdentity(process.pid);
        if (!ownerStart)
            throw new Error('Linux process identity is required for reference recovery.');
        const journal: Journal = { version: 1, nonce, ref, temporary, pid: process.pid, ownerStart, commit };
        await writeSynced(nextJournal, JSON.stringify(journal) + '\n');
        await rename(nextJournal, journalPath);
        journalRecorded = true;
        await syncDirectory(directory);
        // link is exclusive: an existing Git lock is not overwritten, even if stale.
        await link(candidate, lock);
        await syncReferenceDirectories(directory, reference);
        if (await options.current() !== expected)
            throw new TransactionContractError('conflict', 'Reference changed during publication.');
        await options.onPhase?.('ref-locked');
        renameAttempted = true;
        await rename(lock, reference);
        await syncReferenceDirectories(directory, reference);
        await options.onPhase?.('ref-renamed');
    }
    catch (error) {
        originalError = error;
    }
    try {
        if (journalRecorded)
            await recoverGitReference(directory, nonce);
        else {
            await missing(() => unlink(candidate));
            await missing(() => unlink(nextJournal));
        }
    }
    catch (error) {
        if (renameAttempted)
            throw new ReferenceDurabilityUnknownError(error instanceof Error ? error.message : String(error));
        throw error;
    }
    if (originalError)
        throw originalError;
}
export async function assertNoForeignReferenceLock(directory: string, ref: string): Promise<void> { if (await missing(() => lstat(join(directory, ref) + '.lock')))
    throw new ReferenceRecoveryPendingError('Another Git reference lock exists; its ownership must be resolved before publication or receipt absence can be reported.'); }
