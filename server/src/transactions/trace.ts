import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
export interface TraceMetric {
    calls: number;
    totalMs: number;
    selfMs: number;
    maxMs: number;
}
type Frame = {
    collector: OperationTrace;
    phase: string;
    childrenMs: number;
};
const active = new AsyncLocalStorage<Frame>();
/** Opt-in, process-local timing. No environment variable enables it on live saves. */
export class OperationTrace {
    readonly metrics: Record<string, Record<string, TraceMetric>> = {};
    record(label: string, elapsed: number): void { const frame = active.getStore(); if (!frame || frame.collector !== this)
        return; const phase = this.metrics[frame.phase] ??= {}, metric = phase[label] ??= { calls: 0, totalMs: 0, selfMs: 0, maxMs: 0 }; metric.calls++; metric.totalMs += elapsed; metric.selfMs += elapsed; metric.maxMs = Math.max(metric.maxMs, elapsed); }
    run<T>(phase: string, work: () => T): T { return active.run({ collector: this, phase, childrenMs: 0 }, () => this.measure('end-to-end', work)); }
    measure<T>(label: string, work: () => T): T {
        const parent = active.getStore();
        if (!parent || parent.collector !== this)
            return work();
        const frame: Frame = { collector: this, phase: parent.phase, childrenMs: 0 }, start = performance.now();
        let finished = false;
        const finish = () => { if (finished)
            return; finished = true; const elapsed = performance.now() - start; parent.childrenMs += elapsed; const phase = this.metrics[parent.phase] ??= {}; const metric = phase[label] ??= { calls: 0, totalMs: 0, selfMs: 0, maxMs: 0 }; metric.calls++; metric.totalMs += elapsed; metric.selfMs += Math.max(0, elapsed - frame.childrenMs); metric.maxMs = Math.max(metric.maxMs, elapsed); };
        return active.run(frame, () => { try {
            const result = work();
            if (result && typeof (result as {
                then?: unknown;
            }).then === 'function')
                return Promise.resolve(result).then(value => { finish(); return value; }, error => { finish(); throw error; }) as T;
            finish();
            return result;
        }
        catch (error) {
            finish();
            throw error;
        } });
    }
    /** Benchmark instrumentation only: restore returned wrappers before discarding a fixture. */
    wrap(target: object, method: string, label: string): () => void {
        const object = target as Record<string, unknown>, original = object[method], own = Object.hasOwn(object, method), trace = this;
        if (typeof original !== 'function')
            throw new Error('Missing trace seam ' + method);
        object[method] = function (this: unknown, ...args: unknown[]) { return trace.measure(label, () => Reflect.apply(original, this, args)); };
        return () => { if (own)
            object[method] = original;
        else
            delete object[method]; };
    }
}
export function traceOperationStep<T>(label: string, work: () => T): T { const scope = active.getStore(); return scope ? scope.collector.measure(label, work) : work(); }
