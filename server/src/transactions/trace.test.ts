import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { OperationTrace, traceOperationStep } from './trace.js';
import { hashStream } from '../storage/acquisition.js';
it('leaves untraced hashing unchanged and records a real streaming hash only in its scoped operation', async () => {
    const bytes = Buffer.from('deterministic acquisition bytes'), before = await hashStream(Readable.from([bytes])), trace = new OperationTrace();
    const measured = await trace.run('accept', () => hashStream(Readable.from([bytes])));
    expect(measured).toEqual(before);
    expect(measured.sizeBytes).toBe(bytes.length);
    expect(trace.metrics.accept?.hashing?.calls).toBe(1);
    expect(trace.metrics.accept?.['end-to-end']?.totalMs).toBeGreaterThanOrEqual(trace.metrics.accept!.hashing!.totalMs);
    await hashStream(Readable.from([bytes]));
    expect(trace.metrics.accept?.hashing?.calls).toBe(1);
});
it('preserves synchronous returns/errors and restores instrumented methods', () => {
    const trace = new OperationTrace(), target = { read: (value: number) => value + 1 }, original = target.read, undo = trace.wrap(target, 'read', 'read');
    expect(trace.run('test', () => target.read(2))).toBe(3);
    expect(() => trace.run('test', () => traceOperationStep('failure', () => { throw new Error('same error'); }))).toThrow('same error');
    expect(trace.metrics.test?.failure?.calls).toBe(1);
    undo();
    expect(target.read).toBe(original);
});
it('keeps concurrent phases and collectors separate', async () => {
    const first = new OperationTrace(), second = new OperationTrace();
    await Promise.all([first.run('one', async () => traceOperationStep('inner', async () => 1)), second.run('two', async () => traceOperationStep('inner', async () => 2))]);
    expect(first.metrics.one?.inner?.calls).toBe(1);
    expect(first.metrics.two).toBeUndefined();
    expect(second.metrics.two?.inner?.calls).toBe(1);
});
