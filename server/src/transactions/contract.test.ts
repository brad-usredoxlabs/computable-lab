import { describe, expect, it } from 'vitest';
import { createTransactionReceiptWrite, joinTransactionRequest, assertSameOperation, classifyTransactionFailure, durabilitySatisfied, legacyTransactionCapabilities, relativeRepoPathSchema, requireTransactionCapability, transactionCapabilitiesSchema, transactionFingerprint, transactionId, transactionReceiptDocumentSchema, transactionRequestSchema, validatePublishedReceipt, validateTransactionPlan, type PublishedTransactionReceipt, type TransactionPlan, type TransactionRequest } from './contract.js';
const hash = 'a'.repeat(64), commit = 'b'.repeat(40);
const request: TransactionRequest = { version: 1, repositoryId: 'lab', actorId: 'USR-A', operationId: 'save-1', requestFingerprint: hash, message: 'Save reviewed records', durability: 'embedded-bare', limits: { maxRecords: 3, maxFiles: 3, maxBytes: 4096, maxDurationMs: 1000 }, nesting: 'join' };
const identity = { repositoryId: request.repositoryId, actorId: request.actorId, operationId: request.operationId, requestFingerprint: hash };
function plan(writes: TransactionPlan['writes'] = [{ operation: 'create', path: 'records/MAT-1.yaml', category: 'record', expected: { state: 'absent' }, content: 'é' }]): TransactionPlan { return { request: structuredClone(request), transactionId: transactionId(identity), baseCommit: commit, reads: [{ kind: 'authority', key: 'acl-snapshot', expected: { state: 'present', version: { kind: 'content-sha256', value: hash } } }], writes: [...writes, createTransactionReceiptWrite(request, commit, writes, '2026-11-29T00:00:00.000Z', [{ id: 'MAT-1', type: 'material' }])] }; }
function receipt(): PublishedTransactionReceipt { const write = plan().writes[1]; if (!('content' in write))
    throw new Error('Missing receipt'); return { document: JSON.parse(write.content), commit: 'c'.repeat(40), requiredDurability: 'embedded-bare', reached: ['embedded-bare'], indexState: 'pending', syncState: 'not-required' }; }
describe('phase-one transaction contract', () => {
    it('binds idempotency to repository/actor/operation and fingerprints JSON independently of object key order', () => {
        expect(transactionFingerprint({ b: 2, a: 1 })).toBe(transactionFingerprint({ a: 1, b: 2 }));
        expect(transactionFingerprint([1, 2])).not.toBe(transactionFingerprint([2, 1]));
        expect(() => transactionFingerprint({ invalid: undefined })).toThrow();
        expect(() => transactionFingerprint({ invalid: Infinity })).toThrow();
        for (const key of ['repositoryId', 'actorId', 'operationId'] as const)
            expect(transactionId({ ...identity, [key]: 'other' })).not.toBe(transactionId(identity));
        expect(transactionId({ ...identity, requestFingerprint: 'f'.repeat(64) } as typeof identity)).toBe(transactionId(identity));
    });
    it('requires an explicit actor, bounded budget and join-only nesting', () => {
        for (const patch of [{ actorId: '' }, { repositoryId: '' }, { operationId: '\n' }, { nesting: 'savepoint' }, { limits: { ...request.limits, maxBytes: 0 } }, { limits: { ...request.limits, maxFiles: Infinity } }])
            expect(transactionRequestSchema.safeParse({ ...request, ...patch }).success).toBe(false);
    });
    it('allows only the same identity and request to join or replay', () => {
        expect(() => assertSameOperation(identity, { ...identity })).not.toThrow();
        for (const key of ['repositoryId', 'actorId', 'operationId', 'requestFingerprint'] as const)
            expect(() => assertSameOperation(identity, { ...identity, [key]: key === 'requestFingerprint' ? 'f'.repeat(64) : 'other' })).toThrow();
    });
    it('joins the outer request without relaxing budgets, durability or the outer message', () => {
        const child = { ...request, message: 'Nested helper', limits: { ...request.limits, maxBytes: 99999, maxFiles: 1 } };
        expect(joinTransactionRequest(request, child)).toEqual({ ...request, limits: { ...request.limits, maxFiles: 1 } });
        expect(() => joinTransactionRequest(request, { ...child, durability: 'local-commit' })).toThrow(/durability/);
    });
    it('binds the persisted receipt to exact bytes, preconditions, base and identity', () => {
        const p = plan(), r = p.writes[1];
        if (!('content' in r))
            throw new Error('Missing receipt');
        expect(JSON.parse(r.content).writes[0].afterContentHash).toBe('4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c');
        for (const changed of [{ ...p, writes: [{ ...p.writes[0], content: 'changed' }, r] }, { ...p, baseCommit: 'f'.repeat(40) }, { ...p, writes: [p.writes[0], { ...r, path: 'elsewhere.json' }] }, { ...p, writes: [p.writes[0], { ...r, content: '{}' }] }])
            expect(() => validateTransactionPlan(changed)).toThrow();
        const document = JSON.parse(r.content);
        document.writes[0].expected = { state: 'present', version: { kind: 'git-blob', value: commit } };
        expect(() => validateTransactionPlan({ ...p, writes: [p.writes[0], { ...r, content: JSON.stringify(document) }] })).toThrow();
    });
    it.each(['embedded-git', 'remote-git', 'local-filesystem'] as const)('does not mistake the existing %s backend for a transactional implementation', backend => {
        const capabilities = legacyTransactionCapabilities(backend);
        expect(capabilities.durabilities).toEqual([]);
        expect(() => requireTransactionCapability(capabilities, request)).toThrow(/fallback/);
    });
    it('requires all publication guarantees before advertising a durability mode', () => {
        expect(transactionCapabilitiesSchema.safeParse({ ...legacyTransactionCapabilities('embedded-git'), durabilities: ['embedded-bare'] }).success).toBe(false);
        const capable = { ...legacyTransactionCapabilities('embedded-git'), atomicPublication: true, snapshotReads: true, compareAndSwap: true, crossProcessCoordination: true, durableReceipts: true, durabilities: ['embedded-bare'] };
        expect(requireTransactionCapability(capable, request)).toMatchObject({ atomicPublication: true });
        expect(transactionCapabilitiesSchema.safeParse({ ...capable, backend: 'local-filesystem' }).success).toBe(false);
    });
    it.each(['/etc/passwd', '../records/a', 'records/../a', 'records//a', 'records/.git/config', 'C:/records/a', 'records\\a', 'records/./a', 'records/\na'])('rejects unsafe repository path %s', path => { expect(relativeRepoPathSchema.safeParse(path).success).toBe(false); });
    it('enforces unique paths/dependencies, presence preconditions and an append-only receipt', () => {
        const p = plan();
        expect(validateTransactionPlan(p).usage).toEqual({ records: 2, files: 2, bytes: p.writes.reduce((sum, write) => sum + ('content' in write ? Buffer.byteLength(write.content, 'utf8') : 0), 0) });
        for (const changed of [{ ...p, writes: [...p.writes, p.writes[0]] }, { ...p, reads: [...p.reads, ...p.reads] }, { ...p, transactionId: 'TXN-' + 'F'.repeat(64) }, { ...p, writes: p.writes.slice(0, 1) }, { ...p, writes: [{ ...p.writes[0], operation: 'update' }] }, { ...p, writes: [...p.writes, { operation: 'create', category: 'repository-file', path: 'records/MAT-1.yaml/child', expected: { state: 'absent' }, content: '' }] }])
            expect(() => validateTransactionPlan(changed)).toThrow();
    });
    it('counts UTF-8 bytes, policies, revisions and receipt overhead against limits', () => {
        for (const limits of [{ maxRecords: 1 }, { maxFiles: 1 }, { maxBytes: 3 }]) {
            const p = plan();
            p.request.limits = { ...p.request.limits, ...limits };
            expect(() => validateTransactionPlan(p)).toThrow(/budget/);
        }
        expect(() => validateTransactionPlan(plan(), 1001)).toThrow(/budget/);
        expect(() => validateTransactionPlan(plan(), NaN)).toThrow();
    });
    it('counts ownership policies, revisions and receipts as record overhead',()=>{
 const p=plan([{operation:'create',path:'records/POL-1.yaml',category:'access-policy',expected:{state:'absent'},content:'policy'},{operation:'create',path:'records/REV-1.yaml',category:'record-revision',expected:{state:'absent'},content:'revision'},{operation:'create',path:'records/MAT-1.yaml',category:'record',expected:{state:'absent'},content:'material'}]);
 p.request.limits={...p.request.limits,maxFiles:4,maxRecords:3};expect(()=>validateTransactionPlan(p)).toThrow(/budget/);p.request.limits.maxRecords=4;expect(validateTransactionPlan(p).usage.records).toBe(4);
 });
 it('requires update/delete tokens and forbids delete content', () => {
        const p = plan([{ operation: 'delete', category: 'record', path: 'records/a', expected: { state: 'present', version: { kind: 'git-blob', value: commit } } }]);
        expect(() => validateTransactionPlan(p)).not.toThrow();
        expect(() => validateTransactionPlan({ ...p, writes: [{ ...p.writes[0], content: 'unexpected' }, p.writes[1]] })).toThrow();
    });
    it('reserves an append-only, operation-bound record notification namespace', () => {
        const path = '.computable/record-transactions/' + transactionId(request) + '.json';
        const valid = {operation:'create' as const,category:'repository-file' as const,path,expected:{state:'absent' as const},content:'{}'};
        expect(() => validateTransactionPlan(plan([valid]))).not.toThrow();
        for(const write of [
          {...valid,path:'.computable/record-transactions/another.json'},
          {...valid,category:'record' as const},
          {...valid,operation:'update' as const,expected:{state:'present' as const,version:{kind:'git-blob' as const,value:commit}}},
        ]) expect(() => validateTransactionPlan(plan([write]))).toThrow(/notification/);
    });
    it('keeps the containing commit outside the persisted receipt and rejects foreign receipts', () => {
        const r = receipt();
        expect(validatePublishedReceipt(r, request)).toEqual(r);
        expect(transactionReceiptDocumentSchema.safeParse({ ...r.document, commit: r.commit }).success).toBe(false);
        expect(() => validatePublishedReceipt(r, { ...request, actorId: 'USR-B' })).toThrow();
        expect(() => validatePublishedReceipt({ ...r, commit: 'no-changes' }, request)).toThrow();
    });
    it('reports committed and uncertain outcomes without inviting a new scientific write', () => {
        const error = { code: 'storage' as const, message: 'Connection lost' };
        expect(classifyTransactionFailure(request, { state: 'not-published' }, error)).toMatchObject({ status: 'not-committed', recovery: 'retry-same-operation' });
        expect(classifyTransactionFailure(request, { state: 'unknown' }, error)).toMatchObject({ status: 'outcome-unknown', recovery: 'lookup-receipt' });
        expect(classifyTransactionFailure(request, { state: 'published', receipt: receipt() }, error)).toMatchObject({ status: 'committed', postCommitError: 'Connection lost' });
    });
    it('keeps remote-required/local-committed separate from fully acknowledged durability', () => {
        const r = { ...receipt(), document: { ...receipt().document, durability: 'remote-ack' as const }, requiredDurability: 'remote-ack' as const, reached: ['local-commit' as const], syncState: 'failed' as const };
        expect(durabilitySatisfied(validatePublishedReceipt(r, { ...request, durability: 'remote-ack' }))).toBe(false);
        expect(durabilitySatisfied(receipt())).toBe(true);
    });
});
