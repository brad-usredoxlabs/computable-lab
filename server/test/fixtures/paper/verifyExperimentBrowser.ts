import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { expect } from 'vitest';
import type { FastifyInstance } from 'fastify';

export async function browserLoop(
  app: FastifyInstance,
  root: string,
  criterion: Record<string, unknown>,
  reference: string,
  observations: string[],
  ingest: () => Promise<void>,
  refresh: () => Promise<void>,
) {
  const repo = fileURLToPath(new URL('../../../../', import.meta.url));
  const requireApp = createRequire(join(repo, 'app/package.json'));
  const { build, preview } = await import(
    join(requireApp.resolve('vite/package.json'), '../dist/node/index.js')
  );
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const fixture = join(repo, 'app/e2e/fixtures/paper-reader');
  const options = {
    configFile: false,
    root: fixture,
    logLevel: 'error',
    cacheDir: join(root, 'vite'),
    esbuild: { jsx: 'automatic' },
    build: {
      outDir: join(root, 'experiment-assets'),
      rollupOptions: { input: join(fixture, 'experiment.html') },
    },
  };
  await build(options);
  const vite = await preview({
    ...options,
    preview: {
      host: '127.0.0.1',
      port: 0,
      proxy: { '/api': { target: address, rewrite: (url: string) => url.slice(4) } },
    },
  });
  try {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      page.setDefaultTimeout(20000);
      await page.addInitScript(() => localStorage.setItem('cl.currentUserId', 'USR-CONTRACT'));
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      const url = vite.resolvedUrls.local[0] + 'experiment.html?run=' + criterion.run;
      await page.goto(url);
      await page.getByText('Predictions and run evidence', { exact: true }).click();
      await page.getByLabel('Mechanism', { exact: true }).selectOption(String(criterion.mechanism));
      await page.getByLabel('Paper assertion', { exact: true }).selectOption(String(criterion.assertion));
      await page.getByLabel('Supporting observation').selectOption(reference);
      for (const [field, key] of [
        ['Measurement metric', 'readout'],
        ['Intervention group description', 'intervention'],
        ['Comparator group description', 'comparator'],
        ['Timepoint', 'timepoint'],
        ['Specimen', 'specimen'],
      ])
        await page.getByLabel(field!, { exact: true }).fill(String(criterion[key!]));
      await page.getByRole('button', { name: 'Freeze prediction' }).click();
      const frozen = page.getByRole('status').filter({ hasText: 'Frozen prediction' });
      await frozen.waitFor();
      const id = (await frozen.innerText()).split(' ').at(-1)!;
      await ingest();
      await refresh();
      await page.reload();
      await page.getByText('Predictions and run evidence', { exact: true }).click();
      await page.getByLabel('Run measurement').selectOption('MSR-BROWSER');
      await page.getByLabel('Evaluate prediction').selectOption(id);
      await page.getByLabel('Measurement row').selectOption('0');
      await page.getByLabel('Measurement definition').selectOption('MEASURE-SHARE');
      await page.getByLabel('Source experiment').selectOption('EXP-FIXTURE');
      await page.getByLabel('Intervention group ID').fill('treated');
      await page.getByLabel('Comparator group ID').fill('control');
      await page.getByLabel('Observed timepoint').fill(String(criterion.timepoint));
      await page.getByLabel('Observed specimen').fill(String(criterion.specimen));
      await page.getByLabel('Quality control').selectOption('passed');
      await page.getByLabel('Acquired at (local time)').fill(
        await page.evaluate(() => {
          const d = new Date();
          const input = document.createElement('input');
          input.type = 'datetime-local';
          input.value = new Date(d.getTime() - 60000 * d.getTimezoneOffset()).toISOString().slice(0, 23);
          return input.value;
        }),
      );
      await page.getByRole('button', { name: 'Save reviewed result' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved observation' }).waitFor();
      await refresh();
      await page.reload();
      await page.getByText('Observation datasets', { exact: true }).click();
      await page.getByLabel('Reference observation').selectOption(reference);
      await page.getByLabel('Candidate observations').selectOption(observations);
      await page.getByRole('button', { name: 'Freeze dataset' }).click();
      await page.getByRole('heading', { name: /2 eligible/ }).waitFor();
      await page.getByRole('cell', { name: '≈ 2.4 fold' }).waitFor();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download snapshot JSON' }).click();
      const file = await (await download).path();
      expect(JSON.parse(await readFile(file!, 'utf8')).rows).toHaveLength(2);
      await page.getByRole('status').filter({ hasText: 'Export receipt' }).waitFor();
      expect(errors).toEqual([]);
    } catch (err) {
      throw new Error(String(err) + '\n' + (await page.locator('body').innerText()).slice(0, 3000));
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      vite.httpServer.close((err?: Error) => (err ? reject(err) : resolve())),
    );
  }
}
