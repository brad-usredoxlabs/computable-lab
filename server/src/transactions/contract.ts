/** Shared schemas and pure contract helpers. Git publication lives in repo/. */
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { contentHash } from '../revisions/RecordRevisionService.js';
const identifier = z.string().min(1).max(512).refine(value => value.trim() === value && !/[\x00-\x1f\x7f]/.test(value), 'Use a nonblank identifier without control characters.');
export const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
export const gitOidSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
export const transactionIdSchema = z.string().regex(/^TXN-[A-F0-9]{64}$/);
export const durabilitySchema = z.enum(['local-commit', 'embedded-bare', 'remote-ack']);
export const transactionIdentitySchema = z.object({ repositoryId: identifier, actorId: identifier, operationId: identifier, requestFingerprint: sha256Schema }).strict();
export const transactionLimitsSchema = z.object({ maxRecords: z.number().int().positive().safe(), maxFiles: z.number().int().positive().safe(), maxBytes: z.number().int().positive().safe(), maxDurationMs: z.number().int().positive().safe() }).strict();
export const transactionRequestSchema = transactionIdentitySchema.extend({ version: z.literal(1), message: identifier, durability: durabilitySchema, limits: transactionLimitsSchema, nesting: z.literal('join') }).strict();
export const transactionCapabilitiesSchema = z.object({ version: z.literal(1), backend: z.enum(['embedded-git', 'remote-git', 'local-filesystem']), atomicPublication: z.boolean(), snapshotReads: z.boolean(), compareAndSwap: z.boolean(), crossProcessCoordination: z.boolean(), durableReceipts: z.boolean(), durabilities: z.array(durabilitySchema), diagnostic: z.string().optional() }).strict().superRefine((value, ctx) => {
    if (new Set(value.durabilities).size !== value.durabilities.length)
        ctx.addIssue({ code: 'custom', path: ['durabilities'], message: 'Duplicate durability capability.' });
    if (value.durabilities.length && ![value.atomicPublication, value.snapshotReads, value.compareAndSwap, value.crossProcessCoordination, value.durableReceipts].every(Boolean))
        ctx.addIssue({ code: 'custom', message: 'Transactional durability requires the complete publication/read/recovery contract.' });
    if (value.backend !== 'embedded-git' && value.durabilities.includes('embedded-bare'))
        ctx.addIssue({ code: 'custom', message: 'Embedded-bare durability belongs to the embedded backend.' });
    if (value.backend !== 'remote-git' && value.durabilities.includes('remote-ack'))
        ctx.addIssue({ code: 'custom', message: 'Remote acknowledgement belongs to the remote Git backend.' });
});
export const relativeRepoPathSchema = z.string().min(1).refine(path => !path.startsWith('/') && !/^[a-z]:/i.test(path) && !/[\\\x00-\x1f\x7f]/.test(path) && path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git'), 'Use a repository-relative path without traversal or Git metadata.');
export const versionTokenSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('content-sha256'), value: sha256Schema }).strict(),
    z.object({ kind: z.literal('git-blob'), value: gitOidSchema }).strict(),
]);
export const expectedVersionSchema = z.discriminatedUnion('state', [
    z.object({ state: z.literal('absent') }).strict(),
    z.object({ state: z.literal('present'), version: versionTokenSchema }).strict(),
]);
export const dependencySchema = z.object({ kind: z.enum(['record', 'file', 'authority', 'discovery']), key: identifier, expected: expectedVersionSchema }).strict();
const categorySchema = z.enum(['record', 'access-policy', 'record-revision', 'receipt', 'repository-file']);
const fileBase = { path: relativeRepoPathSchema, category: categorySchema };
export const transactionWriteSchema = z.discriminatedUnion('operation', [
    z.object({ ...fileBase, operation: z.literal('create'), expected: z.object({ state: z.literal('absent') }).strict(), content: z.string() }).strict(),
    z.object({ ...fileBase, operation: z.literal('update'), expected: z.object({ state: z.literal('present'), version: versionTokenSchema }).strict(), content: z.string() }).strict(),
    z.object({ ...fileBase, operation: z.literal('delete'), expected: z.object({ state: z.literal('present'), version: versionTokenSchema }).strict() }).strict(),
]);
export const transactionPlanSchema = z.object({ request: transactionRequestSchema, transactionId: transactionIdSchema, baseCommit: gitOidSchema, reads: z.array(dependencySchema), writes: z.array(transactionWriteSchema) }).strict();
const manifestWriteSchema = z.object({ path: relativeRepoPathSchema, category: z.enum(['record', 'access-policy', 'record-revision', 'repository-file']), operation: z.enum(['create', 'update', 'delete']), expected: expectedVersionSchema, afterContentHash: sha256Schema.optional() }).strict().superRefine((value, ctx) => {
    if ((value.operation === 'delete') === Boolean(value.afterContentHash))
        ctx.addIssue({ code: 'custom', message: 'Only create/update entries carry an after-content hash.' });
    if ((value.operation === 'create') !== (value.expected.state === 'absent'))
        ctx.addIssue({ code: 'custom', message: 'Create requires absence; update/delete require an existing version.' });
});
/** The committed document deliberately has no SHA of its own containing commit. */
export const transactionReceiptDocumentSchema = z.object({ version: z.literal(1), identity: transactionIdentitySchema, transactionId: transactionIdSchema, baseCommit: gitOidSchema, durability: durabilitySchema, recordedAt: z.string().datetime(), writes: z.array(manifestWriteSchema), resultRefs: z.array(z.object({ id: identifier, type: identifier, revisionId: identifier.optional() }).strict()) }).strict();
export const publishedReceiptSchema = z.object({ document: transactionReceiptDocumentSchema, commit: gitOidSchema, requiredDurability: durabilitySchema, reached: z.array(durabilitySchema), indexState: z.enum(['pending', 'complete', 'failed']), syncState: z.enum(['not-required', 'pending', 'complete', 'failed']) }).strict().superRefine((value, ctx) => {
    if (new Set(value.reached).size !== value.reached.length)
        ctx.addIssue({ code: 'custom', message: 'Duplicate reached durability.' });
    if (value.reached.length === 0)
        ctx.addIssue({ code: 'custom', message: 'A published receipt must identify a reached durable commit point.' });
});
export type TransactionIdentity = z.infer<typeof transactionIdentitySchema>;
export type TransactionRequest = z.infer<typeof transactionRequestSchema>;
export type TransactionCapabilities = z.infer<typeof transactionCapabilitiesSchema>;
export type TransactionPlan = z.infer<typeof transactionPlanSchema>;
export type TransactionWrite = z.infer<typeof transactionWriteSchema>;
export type TransactionReceiptDocument = z.infer<typeof transactionReceiptDocumentSchema>;
export type PublishedTransactionReceipt = z.infer<typeof publishedReceiptSchema>;
export type TransactionFailureCode = 'invalid-plan' | 'conflict' | 'forbidden' | 'validation' | 'limit' | 'unsupported' | 'storage';
export type TransactionResult = {
    status: 'committed';
    receipt: PublishedTransactionReceipt;
    replayed: boolean;
    postCommitError?: string;
} | {
    status: 'not-committed';
    error: {
        code: TransactionFailureCode;
        message: string;
    };
    recovery: 'correct-input' | 'review-again' | 'retry-same-operation';
} | {
    status: 'outcome-unknown';
    identity: TransactionIdentity;
    diagnostic: string;
    recovery: 'lookup-receipt';
};
export type PublicationEvidence = {
    state: 'not-published';
} | {
    state: 'unknown';
} | {
    state: 'published';
    receipt: PublishedTransactionReceipt;
};
export const committedReadSnapshotSchema = z.object({ repositoryId: identifier, commit: gitOidSchema }).strict();
export type CommittedReadSnapshot = z.infer<typeof committedReadSnapshotSchema>;
/** Implementations must provide the complete publication/read/recovery guarantees. */
export interface TransactionPublisher {
    transactionCapabilities(): TransactionCapabilities;
    publish(plan: TransactionPlan): Promise<TransactionResult>;
    lookupReceipt(identity: TransactionIdentity): Promise<PublishedTransactionReceipt | null>;
    resumeTransaction(identity: TransactionIdentity): Promise<TransactionResult>;
}
export class TransactionContractError extends Error {
    constructor(public code: TransactionFailureCode, message: string) { super(message); this.name = 'TransactionContractError'; }
}
export function transactionId(identity: Pick<TransactionIdentity, 'repositoryId' | 'actorId' | 'operationId'>): string {
    const key = z.object({ repositoryId: identifier, actorId: identifier, operationId: identifier }).strict().parse({ repositoryId: identity.repositoryId, actorId: identity.actorId, operationId: identity.operationId });
    return 'TXN-' + contentHash(key).toUpperCase();
}
/** Canonical fingerprints bind JSON input, not clock times or object key order. */
export function transactionFingerprint(input: unknown): string { return contentHash(z.json().parse(input)); }
export function assertSameOperation(parent: TransactionIdentity, child: TransactionIdentity): void {
    for (const value of [parent, child])
        transactionIdentitySchema.parse({ repositoryId: value.repositoryId, actorId: value.actorId, operationId: value.operationId, requestFingerprint: value.requestFingerprint });
    if (transactionId(parent) !== transactionId(child) || parent.requestFingerprint !== child.requestFingerprint)
        throw new TransactionContractError('conflict', 'Nested work or receipt replay must retain the repository, actor, operation and request fingerprint.');
}
/** Nested work shares the outer publication and can only tighten its budgets.
 * The future unit of work must retain the outer start time (no reset of deadlines).
 */
export function joinTransactionRequest(parentInput: TransactionRequest, childInput: TransactionRequest): TransactionRequest {
    const parent = transactionRequestSchema.parse(parentInput), child = transactionRequestSchema.parse(childInput);
    assertSameOperation(parent, child);
    if (parent.durability !== child.durability)
        throw new TransactionContractError('conflict', 'Nested work cannot change the outer durability requirement.');
    const limits = { ...parent.limits };
    for (const key of Object.keys(limits) as Array<keyof typeof limits>)
        limits[key] = Math.min(limits[key], child.limits[key]);
    return { ...parent, limits };
}
export function transactionReceiptPath(identity: Pick<TransactionIdentity, 'repositoryId' | 'actorId' | 'operationId'>): string { return '.computable/transactions/' + transactionId(identity) + '.json'; }
function writeManifest(writes: TransactionWrite[]): TransactionReceiptDocument['writes'] {
    return writes.filter(write => write.category !== 'receipt').map(write => ({ path: write.path, category: write.category as TransactionReceiptDocument['writes'][number]['category'], operation: write.operation, expected: write.expected, ...('content' in write ? { afterContentHash: createHash('sha256').update(write.content, 'utf8').digest('hex') } : {}) })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}
/** Pure staging helper. The receipt excludes itself to avoid a self-hash cycle. */
export function createTransactionReceiptWrite(requestInput: TransactionRequest, baseCommit: string, writes: TransactionWrite[], recordedAt: string, resultRefs: TransactionReceiptDocument['resultRefs'] = []): TransactionWrite {
    const request = transactionRequestSchema.parse(requestInput);
    z.array(transactionWriteSchema).parse(writes);
    if (writes.some(write => write.category === 'receipt'))
        throw new TransactionContractError('invalid-plan', 'Pass only domain writes when building the receipt.');
    const document = transactionReceiptDocumentSchema.parse({ version: 1, identity: { repositoryId: request.repositoryId, actorId: request.actorId, operationId: request.operationId, requestFingerprint: request.requestFingerprint }, transactionId: transactionId(request), baseCommit, durability: request.durability, recordedAt, writes: writeManifest(writes), resultRefs });
    return { operation: 'create', category: 'receipt', path: transactionReceiptPath(request), expected: { state: 'absent' }, content: JSON.stringify(document) + '\n' };
}
/** Existing commitFiles implementations do not imply this stronger contract. */
export function legacyTransactionCapabilities(backend: TransactionCapabilities['backend']): TransactionCapabilities {
    return transactionCapabilitiesSchema.parse({ version: 1, backend, atomicPublication: false, snapshotReads: false, compareAndSwap: false, crossProcessCoordination: false, durableReceipts: false, durabilities: [], diagnostic: 'Phase one defines the contract; this backend has not implemented transaction publication.' });
}
export function requireTransactionCapability(input: unknown, request: TransactionRequest): TransactionCapabilities {
    transactionRequestSchema.parse(request);
    const capabilities = transactionCapabilitiesSchema.parse(input);
    if (!capabilities.durabilities.includes(request.durability))
        throw new TransactionContractError('unsupported', 'The requested transactional durability is unavailable; a serial-write fallback is not permitted.');
    return capabilities;
}
export function validateTransactionPlan(input: unknown, elapsedMs = 0): {
    plan: TransactionPlan;
    usage: {
        records: number;
        files: number;
        bytes: number;
    };
} {
    const plan = transactionPlanSchema.parse(input), limits = plan.request.limits;
    if (plan.transactionId !== transactionId(plan.request))
        throw new TransactionContractError('invalid-plan', 'Transaction identity does not match its request.');
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0)
        throw new TransactionContractError('invalid-plan', 'Elapsed time must be finite and nonnegative.');
    const paths = new Set<string>(), dependencies = new Set<string>();
    let records = 0, bytes = 0, receipts = 0;
    for (const read of plan.reads) {
        const key = JSON.stringify([read.kind, read.key]);
        if (dependencies.has(key))
            throw new TransactionContractError('invalid-plan', 'Duplicate read dependency: ' + read.key);
        dependencies.add(key);
    }
    for (const write of plan.writes) {
        if (paths.has(write.path))
            throw new TransactionContractError('invalid-plan', 'Duplicate write path: ' + write.path);
        paths.add(write.path);
        if (write.category !== 'repository-file')
            records++;
        if (write.category === 'receipt') {
            receipts++;
            if (write.operation !== 'create')
                throw new TransactionContractError('invalid-plan', 'A new transaction receipt must be append-only.');
        }
        if (write.path.startsWith('.computable/transactions/') && write.category !== 'receipt')
            throw new TransactionContractError('invalid-plan', 'The receipt namespace is reserved.');
        if (write.path.startsWith('.computable/record-transactions/') && (write.category !== 'repository-file' || write.operation !== 'create' || write.path !== '.computable/record-transactions/' + plan.transactionId + '.json'))
            throw new TransactionContractError('invalid-plan', 'The record notification namespace is append-only and bound to the transaction.');
        if ('content' in write)
            bytes += Buffer.byteLength(write.content, 'utf8');
    }
    if (plan.writes.length && receipts !== 1)
        throw new TransactionContractError('invalid-plan', 'A published write set requires exactly one transaction receipt.');
    const receipt = plan.writes.find(write => write.category === 'receipt');
    if (receipt) {
        if (receipt.operation !== 'create' || receipt.path !== transactionReceiptPath(plan.request))
            throw new TransactionContractError('invalid-plan', 'Use the canonical append-only transaction receipt path.');
        const document = transactionReceiptDocumentSchema.parse(JSON.parse(receipt.content));
        assertSameOperation(plan.request, document.identity);
        if (document.transactionId !== plan.transactionId || document.baseCommit !== plan.baseCommit || document.durability !== plan.request.durability || transactionFingerprint(document.writes) !== transactionFingerprint(writeManifest(plan.writes)))
            throw new TransactionContractError('invalid-plan', 'Receipt identity, base, durability and exact write manifest must match the staged plan.');
    }
    for (const path of paths) {
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++)
            if (paths.has(parts.slice(0, i).join('/')))
                throw new TransactionContractError('invalid-plan', 'Overlapping file and child paths.');
    }
    const usage = { records, files: plan.writes.length, bytes };
    if (records > limits.maxRecords || usage.files > limits.maxFiles || bytes > limits.maxBytes || elapsedMs > limits.maxDurationMs)
        throw new TransactionContractError('limit', 'Transaction staging budget exceeded before publication. Use a bounded unit of work.');
    return { plan, usage };
}
export function validatePublishedReceipt(input: unknown, request: TransactionRequest): PublishedTransactionReceipt {
    const receipt = publishedReceiptSchema.parse(input);
    transactionRequestSchema.parse(request);
    assertSameOperation(request, receipt.document.identity);
    if (receipt.document.transactionId !== transactionId(request) || receipt.requiredDurability !== request.durability || receipt.document.durability !== request.durability)
        throw new TransactionContractError('conflict', 'The receipt belongs to another transaction or durability requirement.');
    const paths = receipt.document.writes.map(write => write.path);
    if (new Set(paths).size !== paths.length)
        throw new TransactionContractError('invalid-plan', 'Duplicate receipt write path.');
    return receipt;
}
export function durabilitySatisfied(receipt: PublishedTransactionReceipt): boolean { return receipt.reached.includes(receipt.requiredDurability); }
/** Publication certainty dominates an error. A committed save is never an abort. */
export function classifyTransactionFailure(request: TransactionRequest, evidence: PublicationEvidence, error: {
    code: TransactionFailureCode;
    message: string;
}): TransactionResult {
    transactionRequestSchema.parse(request);
    if (evidence.state === 'published')
        return { status: 'committed', receipt: validatePublishedReceipt(evidence.receipt, request), replayed: false, postCommitError: error.message };
    if (evidence.state === 'unknown')
        return { status: 'outcome-unknown', identity: transactionIdentitySchema.parse({ repositoryId: request.repositoryId, actorId: request.actorId, operationId: request.operationId, requestFingerprint: request.requestFingerprint }), diagnostic: error.message, recovery: 'lookup-receipt' };
    return { status: 'not-committed', error, recovery: error.code === 'conflict' ? 'review-again' : error.code === 'storage' ? 'retry-same-operation' : 'correct-input' };
}
