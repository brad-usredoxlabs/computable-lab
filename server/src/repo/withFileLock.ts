import { spawn } from 'node:child_process';
import { traceOperationStep } from '../transactions/trace.js';
export class FileLockTimeoutError extends Error {
}
/** Kernel ownership is released on pipe close or process exit. No stale lock removal. */
export async function withFileLock<T>(path: string, task: () => Promise<T>, options: {
    timeoutMs?: number;
} = {}): Promise<T> {
    if (options.timeoutMs !== undefined && options.timeoutMs <= 0)
        throw new FileLockTimeoutError('Publication lock budget expired.');
    const holder = spawn('flock', ['--no-fork', '--exclusive', path, process.execPath, '-e', "require('node:fs').writeSync(1, 'locked'); process.stdin.resume();"], { stdio: ['pipe', 'pipe', 'pipe'] });
    let errorOutput = '';
    holder.stderr.setEncoding('utf8').on('data', value => { errorOutput += value; });
    const closed = new Promise<void>(resolve => holder.once('close', () => resolve()));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await traceOperationStep('lock-wait', () => new Promise<void>((resolve, reject) => {
            holder.once('error', reject);
            holder.once('close', code => reject(new Error(`Could not acquire publication lock (${code}). ${errorOutput}`)));
            holder.stdout.once('data', () => { clearTimeout(timer); resolve(); });
            if (options.timeoutMs !== undefined)
                timer = setTimeout(() => { reject(new FileLockTimeoutError('Publication lock budget expired.')); holder.kill(); }, options.timeoutMs);
        }));
        return await task();
    }
    finally {
        clearTimeout(timer);
        holder.stdin.end();
        await closed;
    }
}
