import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { chromium, type Browser } from 'playwright';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { createServer } from '../server.js';
import { loadConfig } from '../config/loader.js';
import { resolveAiProfile } from '../config/types.js';
import { create } from '../contracts/recordHarness.js';
import {
  binding,
  originRoute,
  paperPrompt,
  runId,
  threadId,
} from '../../test/fixtures/chat-baseline/replay.js';

import { warmProbe } from '../../test/fixtures/chat-baseline/warmProbe.js';

const routes = [
  { id: 'journey', prompt: 'I want to download some sequences and then perform a sequence alignment.', surface: 'sequence-alignment' },
  { id: 'journey-plan', prompt: 'Describe the path to retrieve sequences and then align them. I only want the plan.', surface: 'sequence-alignment' },
  { id: 'alignment-scope', prompt: 'Open DNA ingestion and alignment.', surface: 'sequence-alignment' },
  { id: 'paper', prompt: paperPrompt, surface: 'paper-intake' },
  {
    id: 'protocol',
    prompt: 'Open the vendor protocol workbench for this run.',
    surface: 'protocol-workbench',
  },
  {
    id: 'ambiguous',
    prompt: 'Take me to ingestion.',
    question: 'Do you mean a research paper or a vendor protocol?',
  },
  { id: 'refused', prompt: 'Open the ingestion review.', surface: 'protocol-review' },
] as const;

describe.skipIf(process.env.CHAT_BASELINE_BROWSER !== '1')('splash navigation replay in Chromium', () => {
  const actor = 'USR-CHAT-BASELINE';
  const model = Fastify();
  const warmCase = process.env.CHAT_WARM_CASE;
  let probe: Awaited<ReturnType<typeof warmProbe>> | undefined;
  let app: Awaited<ReturnType<typeof createServer>>, api: string, root: string, browser: Browser;
  let selected: (typeof routes)[number];
  const paperChoice = 'The paper one.';
  let answeringChoice = false;
  const ui = process.env.CHAT_BASELINE_UI ?? 'http://localhost:5174';
  const measurements: object[] = [];
  beforeAll(async () => {
    model.get('/v1/models', async () => ({ data: [{ id: 'fixture' }] }));
    model.post('/v1/chat/completions', async (req, reply) => {
      const body = req.body as { messages: Array<{ content: string }> };
      expect(body.messages.at(-1)?.content).toContain(answeringChoice ? paperChoice : selected.prompt.trim());
      if ((selected.id === 'journey' || selected.id === 'journey-plan') && 'response_format' in body) {
        expect(JSON.stringify(body.messages)).toContain('sequence-library/align-collection');
        expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(12000);
        expect(body).not.toMatchObject({stream:true});
        return {id:'fixture-route',choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({route:'sequence-library/align-collection',mode:selected.id === 'journey-plan' ? 'describe' : 'start'})}}]};
      }
      if (answeringChoice) expect(body.messages.at(-1)?.content).toContain('open-surface with paper-intake');
      const args = answeringChoice
        ? { intent: 'workspace_action', action: { action: 'open-surface', surface: 'paper-intake' } }
        : 'surface' in selected
          ? { intent: 'workspace_action', action: { action: 'open-surface', surface: selected.surface } }
          : { intent: 'answer', text: selected.question };
      const delta = {
        tool_calls: [
          {
            index: 0,
            id: 'intent',
            type: 'function',
            function: { name: 'agent_intent', arguments: JSON.stringify(args) },
          },
        ],
      };
      return reply
        .type('text/event-stream')
        .send(
          'data: ' +
            JSON.stringify({ id: 'fixture', choices: [{ index: 0, delta, finish_reason: 'tool_calls' }] }) +
            '\n\ndata: [DONE]\n\n',
        );
    });
    const endpoint = await model.listen({ host: '127.0.0.1', port: 0 });
    root = await mkdtemp(join(tmpdir(), 'cl-chat-baseline-'));
    const source = fileURLToPath(new URL('../../../', import.meta.url));
    for (const dir of ['schema', 'config']) await symlink(join(source, dir), join(root, dir));
    const configPath = join(root, 'config.yaml');
    vi.stubEnv('CONFIG_PATH', configPath);
    vi.stubEnv('AI_THREADS_ROOT', join(root, 'threads'));
    vi.stubEnv('JSONLD_INDEX_PATH', join(root, 'jsonld.sqlite'));
    vi.stubEnv('CLA_AI_GATEWAY_URL', '');

    await writeFile(
      configPath,
      JSON.stringify({
        server: { dataDir: join(root, 'data') },
        repositories: [
          {
            id: 'test',
            default: true,
            mode: 'embedded-git',
            git: { branch: 'main' },
            records: { directory: 'records' },
          },
        ],
        ai: { inference: { provider: 'openai-compatible', baseUrl: endpoint + '/v1', model: 'fixture' } },
      }),
    );
    const { initializeApp, createServer } = await import('../server.js');
    const ctx = await initializeApp(root);
    if (process.env.CHAT_BASELINE_BROWSER_CONFIG) {
      const cfg = await loadConfig({ configPath: process.env.CHAT_BASELINE_BROWSER_CONFIG });
      if (!cfg.ai || !ctx.appConfig) throw new Error('A configured inference profile is required.');
      const profile = resolveAiProfile(cfg.ai);
      ctx.appConfig.ai = { inference: profile.inference, ...(profile.agent ? { agent: profile.agent } : {}) };
    }
    if (warmCase && ctx.appConfig?.ai) {
      if (!['immediate', 'paused', 'inflight'].includes(warmCase)) throw new Error('Unknown warm case.');
      const ai = ctx.appConfig.ai;
      probe = await warmProbe(process.env.CHAT_BASELINE_BROWSER_CONFIG ? ai.inference : undefined, warmCase);
      ai.inference = { ...ai.inference, baseUrl: probe.baseUrl, model: probe.model };
      ai.warmup = {
        chatEnabled: true,
        enabled: false,
        debounceMs: warmCase === 'immediate' ? 12000 : warmCase === 'inflight' ? 2000 : 50,
      };
    }
    await create(ctx, 'user', {
      kind: 'user',
      recordId: actor,
      username: 'chat-baseline',
      displayName: 'Chat baseline',
      email: 'baseline@example.test',
      status: 'active',
    });
    await create(ctx, 'run', {
      kind: 'run',
      recordId: runId,
      title: 'Chat baseline run',
      status: 'planned',
      createdBy: actor,
    });
    app = await createServer(ctx, { logLevel: 'silent' });
    api = await app.listen({ host: '127.0.0.1', port: 0 });
    browser = await chromium.launch({ headless: true });
  }, 120000);
  afterAll(async () => {
    await browser?.close();
    await app?.close();
    await model.close();
    await probe?.app.close();
    vi.unstubAllEnvs();
    if (root) await rm(root, { recursive: true, force: true });
  });
  for (const item of routes)
    it(
      item.id,
      async () => {
        selected = item;
        answeringChoice = false;
        const context = await browser.newContext({
          serviceWorkers: 'block',
          viewport: { width: 1440, height: 1000 },
        });
        const scopeThread = item.id === 'paper' ? threadId : threadId + '-' + item.id;
        try {
          await context.addInitScript(
            ({ actor, binding, scopeThread }) => {
              localStorage.setItem('cl.currentUserId', actor);
              sessionStorage.setItem('cl.ai-active-conversation', JSON.stringify(binding));
              sessionStorage.setItem(
                'cl.ai-thread-tab-ids',
                JSON.stringify({ [binding.scope]: scopeThread }),
              );
            },
            { actor, binding, scopeThread },
          );
          // Serve the installed UI from :5174, but send every API read/write to the
          // disposable CL backend. Continue the request so SSE reaches the UI as it arrives.
          await context.route(
            (url) => url.pathname.startsWith('/api/'),
            async (route) => {
              const dest = new URL(route.request().url());
              await route.continue({ url: api + dest.pathname + dest.search });
            },
          );
          const page = await context.newPage();
          page.setDefaultTimeout(process.env.CHAT_BASELINE_BROWSER_CONFIG ? 180000 : 15000);
          page.on('pageerror', (error) => console.error('[browser error]', error.message));
          const startPath = item.id === 'protocol' ? '/runs/' + runId : originRoute;
          await page.goto(ui + startPath, { waitUntil: 'domcontentloaded' });
          const warmBodies: Array<Record<string, unknown>> = [];
          const draftMarker = 'unsent_phase3_probe';
          let draftTransmitted = false;
          page.on('request', (req) => {
            if (req.url().includes(draftMarker) || req.postData()?.includes(draftMarker))
              draftTransmitted = true;
            if (req.method() === 'POST' && new URL(req.url()).pathname.startsWith('/api/ai/chat/warm'))
              warmBodies.push(req.postDataJSON());
          });
          const composer = page.getByRole('textbox', { name: 'Message', exact: true });
          const send = page.getByRole('button', { name: 'Send', exact: true });
          // The restored thread can replace the initial splash composer while the shell mounts.
          await vi.waitFor(
            async () => {
              if ((await composer.inputValue()) !== item.prompt) await composer.fill(item.prompt);
              expect(await send.isEnabled()).toBe(true);
            },
            { timeout: 30000, interval: 100 },
          );
          const stream = page.waitForResponse(
            (r) =>
              r.request().method() === 'POST' &&
              /\/api\/ai\/(assist|draft-events)\/stream$/.test(new URL(r.url()).pathname),
          );
          const log = page.getByRole('log', { name: 'Conversation' }).first();
          const expectedReceipt = {
            journey: /Sequence Library.*Multiple Sequence Alignment/i,
            'journey-plan': /Sequence Library.*Multiple Sequence Alignment/i,
            'alignment-scope': /Which project/i,
            paper: /Enter a DOI or upload the PDF/i,
            protocol: /Workbench proposed for review/i,
            ambiguous: /\?/,
            refused: /needs a target id to route/i,
          }[item.id];
          const start = performance.now();
          const clock = () => Math.round(performance.now() - start);
          // Time the substantive receipt. Progress placeholders also occupy chat bubbles.
          const firstVisible = log
            .locator('.chat-log-msg:visible')
            .filter({ hasText: expectedReceipt })
            .first()
            .waitFor()
            .then(clock, () => null);
          const routeVisible =
            item.id === 'journey' ? page.getByRole('heading',{name:'Import sequences',exact:true}).waitFor().then(clock, () => null) :
            item.id === 'paper'
              ? page
                  .getByLabel('Original claim or question')
                  .waitFor()
                  .then(clock, () => null)
              : undefined;
          await page.getByRole('button', { name: 'Send', exact: true }).click();
          const response = await stream,
            request = response.request().postDataJSON(),
            frames = (await response.text())
              .split('\n')
              .filter((s) => s.startsWith('data: '))
              .map((s) => JSON.parse(s.slice(6)));
          expect(frames.find((f) => f.type === 'error')).toBeUndefined();
          const done = frames.find((f) => f.type === 'done')?.result;
          expect(done?.success, JSON.stringify(done)).toBe(true);
          const receipt = page.getByTestId('harness-chat-pane');
          if (item.id === 'journey') {
            expect(done.notes.join(' ')).toMatch(/Sequence Library.*Multiple Sequence Alignment/i);
            expect(frames.filter(f=>f.type==='agent_task').some(f=>f.view.projection?.route?.split('?')[0]==='/sequences/library')).toBe(true);
            expect(frames.some(f=>f.type==='pipeline_diagnostics'&&f.outcome==='gap')).toBe(false);
            await page.waitForURL(url=>url.pathname==='/sequences/library');
            await page.getByRole('heading',{name:'Import sequences',exact:true}).waitFor();
            expect(await firstVisible).not.toBeNull();
            expect(done.notes.join(' ')).toMatch(/save a versioned collection/i);
            expect(await receipt.innerText()).not.toMatch(/did not propose any changes/i);
          } else if (item.id === 'journey-plan' || item.id === 'alignment-scope') {
            expect(new URL(page.url()).pathname).toBe('/splash');
            expect(frames.some(f=>f.type==='agent_action'||f.type==='agent_task'&&f.view.state.tasks.some((t:{actions:unknown[]})=>t.actions.length))).toBe(false);
            if(item.id==='journey-plan') expect(done.notes.join(' ')).toMatch(expectedReceipt);
            else expect(done.clarificationNeeded).toMatch(expectedReceipt);
            expect(await firstVisible).not.toBeNull();
          } else if (item.id === 'paper') {
            expect(request.prompt).toBe(paperPrompt);
            expect(request.context.journeyThread).toMatchObject(binding);
            expect(request.context.journeyThread.originRoute.split('?')[0]).toBe('/splash');
            expect(request.surface).toBe('analysis');
            await page.waitForURL((url) => url.pathname === '/literature/paper-intake');
            await page.getByLabel('Original claim or question').waitFor();
            await receipt
              .getByText(/Enter a DOI or upload the PDF/i)
              .first()
              .waitFor();
            expect(
              frames.some(
                (f) =>
                  f.type === 'agent_task' &&
                  f.view.projection?.route?.split('?')[0] === '/literature/paper-intake',
              ),
            ).toBe(true);
          } else if (item.id === 'protocol') {
            const action = frames.find((f) => f.type === 'agent_action')?.action;
            expect(action).toMatchObject({ surface: 'protocol-workbench', target: { id: runId } });
            expect(await firstVisible).not.toBeNull();
            await page.getByTestId('workstate-card-accept').click();
            await page.waitForURL((url) => url.pathname === '/runs/' + runId + '/protocol');
          } else if (item.id === 'ambiguous') {
            expect(frames.some((f) => f.type === 'agent_action')).toBe(false);
            const questions = [
              ...(done.notes ?? []),
              done.clarificationNeeded,
              done.clarification?.prompt,
              ...(done.clarificationRequests ?? []).map((request: { prompt?: string }) => request.prompt),
            ];
            expect(questions.join(' ')).toMatch(/paper intake/i);
            expect(questions.join(' ')).toMatch(/protocol workbench/i);
            expect(questions.join(' ')).toMatch(/\?/);
            await log
              .locator('.chat-log-msg--assistant:visible')
              .filter({ hasText: expectedReceipt })
              .first()
              .waitFor();
            expect(new URL(page.url()).pathname).toBe('/splash');
          } else {
            expect(frames.find((f) => f.type === 'agent_action')?.action).toMatchObject({
              action: 'open-surface',
              surface: 'protocol-review',
            });
            expect(done.notes?.join(' ') ?? '').not.toMatch(/opened /i);
            await receipt
              .getByText(/needs a target id to route/i)
              .first()
              .waitFor();
            expect(new URL(page.url()).pathname).toBe('/splash');
            expect(await receipt.innerText()).not.toMatch(/opened .*review|did not propose any changes/i);
          }
          const outcomeMs = routeVisible ? await routeVisible : clock();
          const firstVisibleMs = await firstVisible;
          expect(firstVisibleMs).not.toBeNull();
          expect(outcomeMs).not.toBeNull();
          const measurement = {
            passed: true,
            case: item.id,
            model: process.env.CHAT_BASELINE_BROWSER_CONFIG ? 'live' : 'controlled',
            firstVisibleMs,
            outcomeMs,
            path: new URL(page.url()).pathname,
          };
          measurements.push(measurement);
          console.log('[navigation-replay]', measurement);
          if (item.id === 'ambiguous') {
            answeringChoice = true;
            if (probe) {
              await composer.pressSequentially(draftMarker, { delay: 8 });
              await composer.fill(paperChoice);
              if (warmCase === 'paused')
                await vi.waitFor(() => expect(probe!.samples.some((s) => s.end !== undefined)).toBe(true), {
                  timeout: 120000,
                  interval: 40,
                });
              if (warmCase === 'inflight')
                await vi.waitFor(() => expect(probe!.samples.some((s) => s.end === undefined)).toBe(true), {
                  timeout: 120000,
                  interval: 5,
                });
            } else await composer.fill(paperChoice);
            const sendTime = performance.now();
            await page.getByRole('button', { name: 'Send', exact: true }).click();
            await page.waitForURL((url) => url.pathname === '/literature/paper-intake');
            await page.getByLabel('Original claim or question').waitFor();
            if (probe) {
              expect(warmBodies.length).toBeGreaterThan(0);
              for (const body of warmBodies)
                expect(
                  Object.keys(body).every((k) => ['conversationId', 'revision', 'thinking'].includes(k)),
                ).toBe(true);
              expect(draftTransmitted).toBe(false);
              const report = { ...probe.report(sendTime), draftTransmitted };
              expect(report.historyMessages).toBeGreaterThan(0);
              if (warmCase === 'immediate') expect(report.warmCalls).toBe(0);
              else {
                expect(report.warmCalls).toBe(1);
                expect(report.prefixMatches).toBe(true);
                expect(report.affinityMatches).toBe(true);
              }
              if (warmCase === 'paused' && process.env.CHAT_BASELINE_BROWSER_CONFIG)
                expect(report.reusedTokens).toBeGreaterThan(0);
              if (warmCase === 'inflight') expect(report.warmCancelled).toBe(true);
              measurements.push(report);
            }
            measurements.push({
              passed: true,
              case: 'clarification-followup',
              model: measurement.model,
              path: new URL(page.url()).pathname,
            });
          }
        } catch (error) {
          const page = context.pages()[0];
          measurements.push({
            case: item.id,
            model: process.env.CHAT_BASELINE_BROWSER_CONFIG ? 'live' : 'controlled',
            passed: false,
            path: page ? new URL(page.url()).pathname : null,
          });
          if (page)
            console.error(
              '[replay failed]',
              item.id,
              page.url(),
              (await page.locator('body').innerText()).slice(-2400),
            );
          throw error;
        } finally {
          await context.close();
          if (process.env.CHAT_BASELINE_BROWSER_REPORT)
            await writeFile(
              process.env.CHAT_BASELINE_BROWSER_REPORT,
              JSON.stringify(measurements, null, 2) + '\n',
            );
        }
      },
      240000,
    );
});
