import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { withFileLock } from './withFileLock.js';

it('serializes separate lock holders while they read and update the same file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'journey-file-lock-'));
  const counter = join(root, 'counter');
  await writeFile(counter, '0');
  try {
    await Promise.all(Array.from({ length: 4 }, () => withFileLock(join(root, 'lock'), async () => {
      const value = Number(await readFile(counter, 'utf8'));
      await new Promise(resolve => setTimeout(resolve, 5));
      await writeFile(counter, String(value + 1));
    })));
    expect(await readFile(counter, 'utf8')).toBe('4');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
