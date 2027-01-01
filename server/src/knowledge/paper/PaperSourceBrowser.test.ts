import { it, expect, vi } from 'vitest';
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
import { registerMaterialTaskRoutes } from '../../api/routes/material-tasks.js';
import { AgentTaskRuntime } from '../../agent-runtime/AgentTaskRuntime.js';
import { ChatTaskService } from '../../agent-runtime/ChatTaskService.js';
import type { AgentResult } from '../../ai/types.js';
import type { RankedCandidate } from '../../resolve/types.js';
import type { Candidate } from './claimTypes.js';
import { PaperClaimDrafts } from './PaperClaimDraft.js';
import { PaperSourceWorkbench } from './PaperSourceWorkbench.js';
import { proposalSchema } from './PaperClaimExtraction.js';
import { ActionProvenanceService } from '../../provenance/ActionProvenanceService.js';
import { retrievalFixture } from '../../test-support/retrievalFixture.js';
import { createGraphSearchHandlers } from '../../api/handlers/GraphSearchHandlers.js';
import { registerPaperIntakeRoutes } from '../../api/routes/paper-intake.js';

it.skipIf(process.env.PAPER_BROWSER !== '1')(
  'reopens the selected panel and caption after reload and zoom in Chromium',
  async () => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    const f = await recordHarness(),
      app = Fastify();
    let retrieval:Awaited<ReturnType<typeof retrievalFixture>>|undefined;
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
      let liveExtract: import('./PaperClaimExtraction.js').PaperExtractor | undefined;
      f.ctx.paperClaimDrafts = new PaperClaimDrafts(
        f.ctx,
        new PaperSourceWorkbench(f.ctx, blobs),
        () => ({
          resolve: async (query) => query === 'test classification'
            ? [{ curie: 'NCIT:C123', namespace: 'NCIT', label: 'test classification', tier: 3 } as RankedCandidate]
            : [
            {
              curie: 'CHEBI:25413',
              namespace: 'CHEBI',
              label: 'monounsaturated fatty acid',
              tier: 3,
            } as RankedCandidate,
          ],
        }),
        async (input) => {
          if(liveExtract)return liveExtract(input);
          const {selections,pages}=input;
          const page = pages.find((p) => p.pageNumber === (actual ? 5 : 1))!;
          const lines = page.text.split('\n'),
            line = lines.findIndex((l) => l.includes('PS/PI') && l.includes('+3.1'));
          return {
            gaps: [],
            claims: [
              proposalSchema.parse({
                statement: 'Clofibrate increased MUFA in liver PS/PI.',
                phrase: 'MUFA share of fatty acids in liver PS/PI',
                comparison: 'Reported fold changes in treated and control liver PS/PI.',
                bindings: [
                  { role: 'denominator', term: 'fatty acids', surface: 'fatty acids' },
                  { role: 'numerator', term: 'monounsaturated fatty acid', surface: 'MUFA' },
                  {
                    role: 'lipid_fraction',
                    term: 'combined fraction',
                    surface: 'PS/PI',
                    members: [
                      { surface: 'PS', term: 'phosphatidylserine' },
                      { surface: 'PI', term: 'phosphatidylinositol' },
                    ],
                  },
                ],
                evidence: [
                  ...selections.map((e) => ({
                    selectionId: e.id,
                    ...(e.quote === '+3.1' ? { purpose: 'component-fold' } : {}),
                  })),
                  {
                    purpose: 'total-fold',
                    label: 'Total fatty acids',
                    quote: '+1.3',
                    page: page.pageNumber,
                    firstLine: line + 1,
                    startColumn: lines[line]!.indexOf('+1.3'),
                  },
                ],
              }),
            ],
          };
        },
      );
      await app.register(
        async (api) => {
          registerMaterialTaskRoutes(api, f.ctx, join(f.root, 'threads'), () => undefined);
          registerPaperIntakeRoutes(api, f.ctx, blobs);
          api.post('/search/graph/plan',(req,reply)=>createGraphSearchHandlers(f.ctx.graphQueryService!).plan(req,reply));
          api.get('/search/graph/capabilities',(req,reply)=>createGraphSearchHandlers(f.ctx.graphQueryService!).capabilities(req,reply));
          api.post('/search/graph',(req,reply)=>createGraphSearchHandlers(f.ctx.graphQueryService!).search(req,reply));
        },
        { prefix: '/api' },
      );
      const mime: Record<string, string> = {
        '.css': 'text/css',
        '.js': 'application/javascript',
        '.mjs': 'application/javascript',
        '.html': 'text/html',
      };
      app.get('/*', async (req, reply) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        const file = resolve(assets, '.' + (!extname(path) ? '/index.html' : path));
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
        await page.goto(address + '/literature/paper-intake');
        await page.getByLabel('Original claim or question').waitFor();
        const intake = page.locator('[data-journey-board="paper-intake"]');
        const uploadFirst = await intake.evaluate(el =>
          !!(el.querySelector('input[type="file"]')!.compareDocumentPosition(el.querySelector('textarea')!) &
             Node.DOCUMENT_POSITION_FOLLOWING));
        expect(uploadFirst).toBe(true);
        await page.getByLabel('Upload PDF', { exact: true }).setInputFiles(upload);
        const number = page.getByLabel('Page', { exact: true }),
          area = page.getByLabel('Extracted page text');
        await number.waitFor();
        const pinned = new URL(page.url());
        const documentLink = new URL((await page.getByRole('link',{name:'Open in Library'}).getAttribute('href'))!, address);
        pinned.searchParams.set('paper',documentLink.searchParams.get('doc')!);
        pinned.searchParams.set('paperVersion',documentLink.searchParams.get('version')!);
        pinned.pathname = '/library';
        pinned.searchParams.set('view', 'claims');
        pinned.searchParams.set('page', actual ? '5' : '1');
        expect(pinned.searchParams.get('paperVersion')).toBeTruthy();
        // Simulate a newer edition appearing between opening and citing.
        // Only the original edition has real bytes in this disposable lab.
        const reviewPath = '**/paper-intake/reviews/' + pinned.searchParams.get('paper');
        await page.route(reviewPath, async route => {
          const response = await route.fetch();
          const review = await response.json();
          review.versions.push({revisionRef:{id:'REV-newer'}});
          await route.fulfill({response, json:review});
        });
        await page.goto(pinned.href);
        await page.getByRole('heading',{name:'Review evidence'}).waitFor();
        await number.waitFor();
        await page.unroute(reviewPath);
        expect(await page.getByLabel('Upload PDF',{exact:true}).count()).toBe(0);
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
        await vi.waitFor(async () => expect(await number.inputValue()).toBe(actual ? '5' : '1'), {timeout:5000});
        await vi.waitFor(async () => expect(await page.locator('.paper-inspect q').innerText()).toBe('+3.1'), {timeout:5000});
        expect(
          await area.evaluate((field: HTMLTextAreaElement) =>
            field.value.slice(field.selectionStart, field.selectionEnd),
          ),
        ).toBe('+3.1');
        const original = 'clofibrate increases the proportion of fatty acids that are MUFA';
        await page.getByLabel('Original claim or question').fill(original);
        await page.getByRole('button', { name: 'Extract claims' }).click();
        const wording = page.getByLabel('Reviewed wording');
        await wording.fill('MUFA share in liver PS/PI increased with clofibrate.');
        await page.getByRole('button', { name: 'Update wording' }).click();
        await page.getByText('increased with clofibrate.', { exact: false }).first().waitFor();
        await page.reload();
        await wording.waitFor();
        expect(await page.getByLabel('Original claim or question').inputValue()).toBe(original);
        expect(await wording.inputValue()).toBe('MUFA share in liver PS/PI increased with clofibrate.');
        await page.getByRole('button', { name: 'MUFA', exact: true }).first().click();
        await page.getByText('Numerator · MUFA', { exact: true }).last().waitFor();
        const termField = page.getByLabel('Search ontology or edit term');
        await termField.fill('test classification');
        await page.getByText(/No matches returned for “test classification”/).waitFor();
        await page.getByLabel('Ontology search scope').selectOption('all');
        await page.getByRole('button', {name: /test classification.*NCIT:C123/}).click();
        await page.getByText('test classification (NCIT:C123) · test classification', {exact:true}).waitFor();
        const popup = page.waitForEvent('popup');
        await page.getByRole('link', {name:/Edit my search defaults/}).click();
        const settings = await popup;
        const prefixes = settings.getByLabel('Ontologies to search');
        await prefixes.fill('NCIT, local');
        await settings.getByRole('button', { name: 'Save my default' }).click();
        await settings.getByText('Your search default is saved.').waitFor();
        await settings.reload();
        await prefixes.waitFor();
        expect(await prefixes.inputValue()).toBe('NCIT, local');
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page.getByLabel('Ontology search scope').selectOption({ label: 'Role default · NCIT, local' });
        await page.getByRole('button', {name:/test classification.*NCIT:C123/}).waitFor();
        await settings.getByRole('button', {name:'Use role default'}).click();
        await settings.getByText('Role default restored.').waitFor();
        await settings.close();
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page.getByLabel('Ontology search scope').selectOption({ label:'Role default · CHEBI, local' });
        await page.getByRole('button', { name: 'PS/PI', exact: true }).first().click();
        await page.getByRole('button', { name: 'PI', exact: true }).click();
        await page.getByText('Unresolved term · phosphatidylinositol', { exact: true }).waitFor();
        await page
          .getByRole('button', { name: new RegExp('Open page ' + (actual ? 3 : 2) + ' · lines') })
          .click();
        await page.getByLabel('Selected figure panel').waitFor();
        expect(await page.locator('.paper-inspect q').innerText()).toBe(caption);
        await page.getByRole('button', { name: 'MUFA', exact: true }).first().click();
        await termField.fill('monounsaturated fatty acid');
        await page.getByRole('button', { name: /monounsaturated fatty acid.*CHEBI:25413/ }).click();
        await page
          .getByText('monounsaturated fatty acid (CHEBI:25413) · monounsaturated fatty acid', { exact: true })
          .waitFor();
        const actor = 'USR-CONTRACT',
          threadRoot = join(f.root, 'threads'),
          runtime = new AgentTaskRuntime(f.ctx, threadRoot, actor);
        const id = new URL(page.url()).searchParams.get('agentConversation')!,
          chat = new ChatTaskService(f.ctx, threadRoot);
        for (const [messageId, prompt] of [
          ['denominator', 'Change the denominator to all measured fatty acids.'],
          ['broader', 'Draft the broader can increase claim for this finding.'],
        ] as const) {
          const state = await runtime.get(id),
            task = state.tasks.find((t) => t.taskId === state.activeTaskId)!;
          const response = await chat.run(
            actor,
            prompt,
            'literature',
            {
              labwares: [],
              availableVerbs: [],
              eventSummary: 'Paper',
              journeyThread: { ...state.binding, messageId, originRoute: '/literature/paper-intake' },
              agentTaskTurn: {
                conversationId: id,
                taskId: task.taskId,
                actionId: task.currentActionId!,
                expectedRevision: state.revision,
                purpose: 'continue',
              },
            },
            async (_emit, _instructions, _ctx, read) => {
              const { candidate, draftVersion } = (await read!('inspect_paper_claim', {})) as {
                candidate: Candidate;
                draftVersion: number;
              };
              expect(candidate.derivation?.value).toBeCloseTo(3.1 / 1.3);
              expect(candidate.bindings.find((b) => b.role === 'numerator')?.reference?.id).toBe(
                'CHEBI:25413',
              );
              const proposal =
                messageId === 'denominator'
                  ? {
                      operation: 'edit-paper-claim',
                      bindingId: candidate.bindings.find((b) => b.role === 'denominator')!.id,
                      term: 'all measured fatty acids',
                    }
                  : {
                      operation: 'draft-paper-generalization',
                      statement: 'Clofibrate can increase MUFA share.',
                      range: 'Liver phospholipids under comparable treatment conditions',
                    };
              return {
                success: true,
                notes: [],
                nativeProposal: { ...proposal, candidateId: candidate.id, expectedVersion: draftVersion },
              } as AgentResult;
            },
            () => {},
          );
          expect(response.success, JSON.stringify(response)).toBe(true);
        }
        await page.reload();
        await page.getByRole('button', { name: 'Denominator · fatty acids', exact: true }).click();
        await page.getByText('Unresolved term · all measured fatty acids', { exact: true }).waitFor();
        await page.getByLabel('Experimental unit', { exact: true }).fill('Mouse');
        await page.getByLabel('Intervention group', { exact: true }).fill('Clofibrate');
        await page.getByLabel('Comparator group', { exact: true }).fill('Vehicle');
        await page.getByLabel('Measured pool', { exact: true }).fill('Liver PS/PI');
        await page
          .getByLabel('Fatty acids included in the denominator')
          .fill('All measured fatty acids in the combined fraction');
        await page.getByLabel(/Both cells report/).check();
        await page.getByRole('button', { name: 'Keep comparison details' }).click();
        const selection = page.getByRole('group', { name: 'Findings to prepare for Save' });
        await selection.getByRole('checkbox', { name: /MUFA share in liver PS/ }).check();
        const prepare = selection.getByRole('button', { name: 'Prepare selected findings for Save' });
        await prepare.click();
        await selection.getByText(/prepared with 1 selected/).waitFor();
        await selection.getByRole('checkbox', { name: 'Clofibrate can increase MUFA share.' }).check();
        await prepare.click();
        await selection.getByText(/prepared with 2 selected/).waitFor();
        await page.getByRole('button', { name: 'Save selected claims' }).click();
        await page.getByRole('link', { name: 'Publication receipt' }).waitFor();
        const receiptHref = await page
          .getByRole('link', { name: 'Publication receipt' })
          .getAttribute('href');
        await page.reload();
        expect(await page.getByRole('link', { name: 'Publication receipt' }).getAttribute('href')).toBe(
          receiptHref,
        );
        await page.getByRole('link', { name: 'Observation' }).waitFor();
        expect(new URL(page.url()).pathname).toBe('/library');
        expect(new URL(page.url()).searchParams.get('paperVersion')).toBe(pinned.searchParams.get('paperVersion'));
        const saved = page.url();
        await page.getByRole('button', { name: 'New paper draft' }).click();
        await page.waitForFunction(
          (url) =>
            new URL(location.href).searchParams.get('agentConversation') !==
            new URL(url).searchParams.get('agentConversation'),
          saved,
        );
        await page.getByLabel('Original claim or question').waitFor();
        expect(await page.getByLabel('Original claim or question').inputValue()).toBe('');
        await page.goto(saved);
        expect(await page.getByLabel('Reviewed wording').inputValue()).toContain('MUFA share');
        for (const width of [390, 320]) {
          await page.setViewportSize({ width, height: 840 });
          expect(await intake.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
          await page.locator('[data-journey-board="paper-intake"]').focus();
          expect(
            await page
              .locator('[data-journey-board="paper-intake"]')
              .evaluate((el) => el === document.activeElement),
          ).toBe(true);
          await page.getByRole('button', { name: 'MUFA', exact: true }).first().focus();
          await page.keyboard.press('Enter');
          await page.getByLabel('Search ontology or edit term').waitFor();
        }
        f.ctx.actionProvenance=new ActionProvenanceService(f.ctx,join(f.root,'paper-query-history'));
        retrieval=await retrievalFixture(f.ctx,f.root);
        await retrieval.refresh();
        await page.goto(address+'/find?q='+encodeURIComponent('What supports the claim that clofibrate can increase MUFA share?'));
        const openRow=page.getByRole('button',{name:'Why this result?'}).first();
        await openRow.waitFor({timeout:10000}).catch(async()=>{throw Error(JSON.stringify({errors:pageErrors,find:(await page.locator('body').innerText()).slice(0,2500)}));});
        await openRow.click();
        await page.getByRole('region',{name:'Paper evidence'}).locator('blockquote').filter({hasText:caption.split('\n')[0]!}).waitFor();
        await page.getByRole('button',{name:/Open panel/}).first().click();
        await page.getByRole('region',{name:'Paper evidence'}).locator('img').waitFor();
        // Reproduce the typed-claim path from the original field, including a round trip
        // through the actor's draft list before attaching the evidence and publishing.
        await page.goto(saved);
        await page.getByRole('button',{name:'New paper draft'}).click();
        await page.waitForFunction(url=>new URL(location.href).searchParams.get('agentConversation')!==new URL(url).searchParams.get('agentConversation'),saved);
        const manual='Clofibrate increases the proportion of fatty acids that are MUFA';
        await number.waitFor();
        await page.getByLabel('Original claim or question').fill(manual);
        await page.getByRole('button',{name:'Use my wording as a finding'}).click();
        expect(await page.getByLabel('Reviewed wording').inputValue()).toBe(manual);
        await page.getByRole('link',{name:'My paper drafts'}).click();
        await page.getByRole('link',{name:manual,exact:true}).click();
        await page.getByRole('button',{name:'Attach evidence from PDF'}).click();
        expect(new URL(page.url()).pathname).toBe('/library');
        expect(new URL(page.url()).searchParams.get('paperVersion')).toBe(pinned.searchParams.get('paperVersion'));
        await number.selectOption(actual?'3':'2');
        await highlight(caption);
        await page.getByLabel('Evidence label').fill('Reviewed MUFA caption');
        await page.getByRole('button',{name:'Attach passage to finding'}).click();
        await page.getByText('Evidence attached to the finding.', {exact:true}).waitFor();
        await page.getByRole('button',{name:'Review attached finding for Save'}).click();
        expect(await page.getByLabel('Reviewed MUFA caption',{exact:true}).isChecked()).toBe(true);
        const manualSelection=page.getByRole('group',{name:'Findings to prepare for Save'});
        expect(await manualSelection.getByRole('checkbox',{name:manual,exact:true}).isChecked()).toBe(true);
        await manualSelection.getByRole('button',{name:'Prepare selected findings for Save'}).click();
        await page.getByRole('button',{name:'Save selected claims'}).click();
        await page.getByRole('link',{name:'Publication receipt'}).waitFor();
        await page.reload();
        await page.getByRole('link',{name:'Publication receipt'}).waitFor();
        expect(await page.getByLabel('Reviewed MUFA caption',{exact:true}).isChecked()).toBe(true);
        if (!actual && !process.env.PAPER_LIVE_CLAIMS_CONFIG) {
          const stale = new URL(page.url());
          stale.searchParams.set('paperVersion', 'REV-removed');
          await page.goto(stale.href);
          await page.getByText(/This edition is unavailable/).waitFor();
          expect(await number.count()).toBe(0);
          expect(await page.getByRole('button',{name:'Save selected claims'}).count()).toBe(0);
          await page.route(reviewPath, route => route.fulfill({status:403,json:{error:'Review access revoked'}}));
          await page.goto(saved);
          await page.getByText('Review access revoked').waitFor();
          expect(await number.count()).toBe(0);
          expect(await page.getByRole('button',{name:'Save selected claims'}).count()).toBe(0);
        }
        if(process.env.PAPER_LIVE_CLAIMS_CONFIG) {
          const {loadConfig}=await import('../../config/loader.js');
          const {resolveAiProfile}=await import('../../config/types.js');
          const {createInferenceClient}=await import('../../ai/InferenceClient.js');
          const {paperExtractor}=await import('./PaperClaimExtraction.js');
          const cfg=await loadConfig({configPath:process.env.PAPER_LIVE_CLAIMS_CONFIG});
          const model=resolveAiProfile(cfg.ai!).inference;
          liveExtract=paperExtractor(createInferenceClient(model),model);
          await page.getByRole('button',{name:'Extract claims'}).click();
          await page.getByText(/Added \d+ proposed finding/).waitFor({timeout:100000});
          await page.getByRole('heading',{name:/Evidence \([1-9]\d* attached\)/}).waitFor();
        }
        expect(pageErrors).toEqual([]);
      } finally {
        await browser.close();
      }
    } finally {
      await retrieval?.close();
      await app.close();
      await f.close();
    }
  },
  process.env.PAPER_LIVE_CLAIMS_CONFIG ? 300000 : 180000,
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
