import { spawn } from 'node:child_process';

/** flock keeps the lock in the kernel. Closing the pipe or exiting releases
 * it, so a crashed server leaves no stale owner to clean up. Native commits
 * can legitimately exceed thirty seconds; wait for their actual completion. */
export async function withFileLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const holder = spawn('flock', ['--no-fork', '--exclusive', path, process.execPath, '-e',
    "require('node:fs').writeSync(1, 'locked'); process.stdin.resume();"], { stdio: ['pipe', 'pipe', 'pipe'] });
  let errorOutput = '';
  holder.stderr.setEncoding('utf8').on('data', value => { errorOutput += value; });
  const closed = new Promise<void>(resolve => holder.once('close', () => resolve()));
  try {
    await new Promise<void>((resolve, reject) => {
      holder.once('error', reject);
      holder.once('close', code => reject(new Error(`Could not lock ${path} (${code}). ${errorOutput}`)));
      holder.stdout.once('data', () => resolve());
    });
    return await task();
  } finally {
    holder.stdin.end();
    await closed;
  }
}
