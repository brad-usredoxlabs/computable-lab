import { it, expect } from 'vitest';
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { readFile, mkdtemp } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { recordHarness } from '../../contracts/recordHarness.js';
import { LocalIdentityService } from '../../security/LocalIdentityService.js';
import { StorageService } from '../../storage/StorageService.js';
import { ArtifactBlobStore, createArtifactBlobStoreRecorder } from '../../ingestion/ArtifactBlobStore.js';
import { registerPaperIntakeRoutes } from '../../api/routes/paper-intake.js';

it.skipIf(process.env.PAPER_BROWSER !== '1')(
  'reopens the selected panel and caption after reload and zoom in Chromium',
  async () => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    const f = await recordHarness(),
      app = Fastify();
    const actual = process.env.WHEELOCK_PDF;
    const upload = actual ?? join(root, 'server/test/fixtures/paper/example.pdf');
    const caption = actual
      ? 'The MUFA concentrations were substantially increased in all liver\nphospholipid classes, including cardiolipin (CL).'
      : 'The example bars show MUFA abundance.';
    try {
      const assets = join(f.root, 'assets');
      // Resolve Vite from the frontend package, which owns the PDF viewer build.
      const fromApp = createRequire(join(root, 'app/package.json'));
      const vitePackage = fromApp.resolve('vite/package.json');
      const { build } = await import(join(vitePackage, '../dist/node/index.js'));
      await build({
        root: join(root, 'app/e2e/fixtures/paper-reader'),
        configFile: false,
        logLevel: 'warn',
        esbuild: { jsx: 'automatic' },
        build: { outDir: assets, emptyOutDir: true, minify: false, target: 'esnext' },
        resolve: { dedupe: ['react', 'react-dom'] },
      });
      const mountPath = await mkdtemp(join(f.root, 'device-'));
      const storage = new StorageService([
        { id: 'papers', label: 'Private fixture device', kind: 'local-mount', mountPath },
      ]);
      f.ctx.localIdentityService = new LocalIdentityService(f.ctx.store);
      const blobs = new ArtifactBlobStore(
        storage,
        'ingestion-artifacts',
        createArtifactBlobStoreRecorder(f.ctx.store),
      );
      await app.register(async (api) => registerPaperIntakeRoutes(api, f.ctx, blobs), { prefix: '/api' });
      const mime: Record<string, string> = {
        '.css': 'text/css',
        '.js': 'application/javascript',
        '.mjs': 'application/javascript',
        '.html': 'text/html',
      };
      app.get('/*', async (req, reply) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        const file = resolve(assets, '.' + (path === '/' ? '/index.html' : path));
        if (!file.startsWith(assets + '/')) return reply.code(404).send();
        try {
          return reply.type(mime[extname(file)] ?? 'application/octet-stream').send(await readFile(file));
        } catch {
          return reply.code(404).send();
        }
      });
      const address = await app.listen({ host: '127.0.0.1', port: 0 });
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1080 } });
        const pageErrors: string[] = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));
        await page.addInitScript(() => localStorage.setItem('cl.currentUserId', 'USR-CONTRACT'));
        await page.goto(address);
        await page.getByLabel('Upload PDF', { exact: true }).setInputFiles(upload);
        const number = page.getByLabel('Page', { exact: true }),
          area = page.getByLabel('Extracted page text');
        await number.waitFor();
        await number.selectOption(actual ? '5' : '1');
        async function highlight(quote: string, inRow?: string) {
          await page.waitForFunction(
            ({ quote, row }) => {
              const field = document.querySelector<HTMLTextAreaElement>(
                'textarea[aria-label="Extracted page text"]',
              );
              return field?.value.includes(row ?? quote);
            },
            { quote, row: inRow },
          );
          await area.evaluate(
            (field: HTMLTextAreaElement, { quote, row }) => {
              const start = field.value.indexOf(quote, row ? field.value.indexOf(row) : 0);
              if (start < 0) throw new Error('Missing reviewed quote.');
              field.focus();
              field.setSelectionRange(start, start + quote.length);
              field.dispatchEvent(new Event('select', { bubbles: true }));
              document.dispatchEvent(new Event('selectionchange'));
            },
            { quote, row: inRow },
          );
          await page.getByText('Selected on page', { exact: false }).waitFor();
        }
        await highlight('+3.1', 'PS/PI');
        await page.getByLabel('Evidence label').fill('Liver PS/PI MUFA');
        await page.getByRole('button', { name: 'Save passage' }).click();
        await page.getByRole('button', { name: 'Liver PS/PI MUFA', exact: true }).waitFor();
        await number.selectOption(actual ? '3' : '2');
        await highlight(caption);
        await page.getByLabel('Evidence label').fill('Liver MUFA panel');
        await page.getByRole('button', { name: 'Select figure panel' }).click();
        const overlay = page.getByTestId('paper-overlay');
        await overlay.scrollIntoViewIfNeeded();
        const box = (await overlay.boundingBox())!;
        const left = 0.256,
          top = actual ? 0.692 : 0.1,
          width = 0.261,
          height = actual ? 0.069 : 0.2;
        // Zoom out to see the full page while drawing; store normalized page coordinates.
        await page.getByLabel('Zoom').selectOption('0.75');
        await page.waitForFunction(
          (w) => document.querySelector('.paper-overlay')!.getBoundingClientRect().width < w,
          box.width,
        );
        await overlay.scrollIntoViewIfNeeded();
        const b = (await overlay.boundingBox())!;
        await page.mouse.move(b.x + b.width * left, b.y + b.height * top);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width * (left + width), b.y + b.height * (top + height));
        await page.mouse.up();
        await page.getByRole('button', { name: 'Save panel and caption' }).click();
        await page.getByRole('button', { name: 'Liver MUFA panel', exact: true }).waitFor();
        await page.reload();
        await page.getByLabel('Selected figure panel').waitFor();
        expect(await number.inputValue()).toBe(actual ? '3' : '2');
        expect(await page.locator('.paper-inspect q').innerText()).toBe(caption);
        await page.getByLabel('Zoom').selectOption('1.5');
        await page.waitForFunction(
          () => document.querySelector('.paper-overlay')!.getBoundingClientRect().width > 700,
        );
        const ratios = await page.getByLabel('Selected figure panel').evaluate((el) => {
          const r = el.getBoundingClientRect(),
            p = el.parentElement!.getBoundingClientRect();
          return [
            (r.left - p.left) / p.width,
            (r.top - p.top) / p.height,
            r.width / p.width,
            r.height / p.height,
          ];
        });
        [left, top, width, height].forEach((v, i) => expect(Math.abs(ratios[i]! - v)).toBeLessThan(0.008));
        await page.getByRole('button', { name: 'Liver PS/PI MUFA', exact: true }).click();
        expect(await number.inputValue()).toBe(actual ? '5' : '1');
        expect(await page.locator('.paper-inspect q').innerText()).toBe('+3.1');
        expect(
          await area.evaluate((field: HTMLTextAreaElement) =>
            field.value.slice(field.selectionStart, field.selectionEnd),
          ),
        ).toBe('+3.1');
        expect(pageErrors).toEqual([]);
      } finally {
        await browser.close();
      }
    } finally {
      await app.close();
      await f.close();
    }
  },
  180000,
);

// Optional publisher smoke test. Ordinary CI is deterministic and uses the local API fixtures.
it.skipIf(!process.env.PAPER_LIVE_DOI)(
  'acquires an open PDF by DOI and by its resolved URL',
  async () => {
    const { acquireRemote, fetchPaperResource, normalizeChoice } = await import('./PaperAcquisition.js');
    const doi = normalizeChoice({ method: 'doi', value: process.env.PAPER_LIVE_DOI! });
    const attempts: string[] = [];
    const tracked: typeof fetchPaperResource = async (url, limit, accept) => {
      try {
        return await fetchPaperResource(url, limit, accept);
      } catch (err) {
        attempts.push(new URL(url).host + ' ' + (err instanceof Error ? err.message : 'unavailable'));
        throw err;
      }
    };
    const resolved = await acquireRemote(doi, tracked);
    expect(resolved.pdf, attempts.join(', ')).toBeDefined();
    const direct = await acquireRemote({ method: 'url', value: resolved.pdf!.url }, tracked);
    expect(direct.pdf?.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  },
  220000,
);
