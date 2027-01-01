import { it, expect, vi } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { parse } from 'yaml'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { recordHarness, revision } from '../src/contracts/recordHarness.js'
import { registerCllRoutes } from '../src/api/routes/cll.js'
import { searchMaterials } from '../src/cll/materialSearch.js'
import { resolvePiSelection } from '../src/agent-runtime/PiSelection.js'
import { parseCll } from '../src/cll/index.js'

vi.mock('../src/resolve/index.js', async (original) => ({
  ...(await original<object>()),
  createResolveSpineFromContext: () => ({
    resolve: async () => [{ source: 'local-obo', label: 'clofibrate', namespace: 'TEST', curie: 'TEST:123' }],
  }),
}))

// Opt in because this suite needs the app, Pi SDK and Chromium installed.
it.runIf(process.env.PI_BROWSER_TEST === '1')(
  'reviews a material in Chromium against a temporary CL repository',
  async () => {
    const h = await recordHarness()
    const api = Fastify()
    const actor = 'USR-CONTRACT'
    const session = randomUUID()
    const identity = (r: { headers: Record<string, unknown> }) =>
      r.headers['x-cl-session'] === session ? actor : null
    const root = fileURLToPath(new URL('../../', import.meta.url))
    const app = createRequire(join(root, 'app/package.json'))
    const { chromium } = app('@playwright/test')
    const { build } = createRequire(app.resolve('vite'))('esbuild')
    const { registerPi, launch } = await import(new URL('../../pi-lab/web/routes.mjs', import.meta.url).href)
    let browser
    try {
      const profile = join(h.root, 'pi-lab/agent')
      mkdirSync(profile, { recursive: true })
      vi.stubEnv('XDG_CONFIG_HOME', h.root)
      vi.stubEnv('PI_LAB_QWEN_KEY', 'fixture')
      const bundle = await build({
        loader: { '.css': 'empty' },
        stdin: {
          contents: `
      import {createRoot} from 'react-dom/client'
      import {BrowserRouter} from 'react-router-dom'
      import {PiLabChat} from './src/agent/PiChatPane'
      createRoot(document.getElementById('root')).render(<BrowserRouter><PiLabChat/></BrowserRouter>)`,
          loader: 'tsx',
          resolveDir: join(root, 'app'),
        },
        jsx: 'automatic',
        bundle: true,
        write: false,
        outdir: h.root,
        define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
      })
      api.get('/', async (_, reply) =>
        reply.type('text/html').send('<div id="root"></div><script src="/app.js"></script>'),
      )
      api.get('/app.js', async (_, reply) =>
        reply.type('application/javascript').send(bundle.outputFiles[0].text),
      )
      const registry = parse(readFileSync(join(root, 'schema/registry/surfaces/surfaces.yaml'), 'utf8'))
      api.get('/api/surfaces', async () => registry)
      let count = 0
      let navigate: Record<string, unknown> | undefined
      let requestRun = false
      api.post('/v1/chat/completions', async (req, reply) => {
        const anchor = JSON.stringify(req.body).match(/hit-[a-f0-9]{32}/)?.[0]
        const startRun = requestRun
        requestRun = false
        const action = navigate
        navigate = undefined
        const call = action ? ['lab_navigate',action] : startRun
          ? ['lab_navigate', { destination: 'new_run' }]
          : count++ === 0
            ? ['lab_query', { query: 'SEARCH ontology FOR "clofibrate";' }]
            : count === 2
              ? [
                  'lab_propose',
                  {
                    source: `INSERT INTO material(name, domain) VALUES ("clofibrate","chemical") ANCHOR "${anchor}" AS concept;`,
                  },
                ]
              : null
        const delta = call
          ? {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_' + count,
                  type: 'function',
                  function: { name: call[0], arguments: JSON.stringify(call[1]) },
                },
              ],
            }
          : { content: 'Saved successfully' }
        const chunks = [{ role: 'assistant' }, delta, {}].map(
          (d, i) =>
            'data: ' +
            JSON.stringify({
              id: 'test',
              object: 'chat.completion.chunk',
              model: 'qwen4-orchestrator',
              choices: [
                { index: 0, delta: d, finish_reason: i === 2 ? (call ? 'tool_calls' : 'stop') : null },
              ],
            }) +
            '\n\n',
        )
        return reply.type('text/event-stream').send(chunks.join('') + 'data: [DONE]\n\n')
      })
      let worker: import('node:child_process').ChildProcess
      let decisions = 0
      api.addHook('onSend', async (req, reply, body) => {
        if (req.url === '/api/cll/review/decide' && reply.statusCode === 200) {
          decisions++
          reply.code(503)
          return JSON.stringify({ message: 'Response lost after commit' })
        }
        return body
      })
      await api.register(
        async (instance) => {
          registerCllRoutes(
            instance,
            async (r) => identity(r),
            () => undefined,
            h.ctx,
          )
          registerPi(
            instance,
            identity,
            (token: string) => (worker = launch(token)),
            (user: string, selection: any) =>
              user === actor && selection.kind === 'document' && selection.recordId === 'PSR-1' &&
              selection.page === 3 && selection.version === 'REV-1' && selection.part === 'PART-A'
                ? Promise.resolve({...selection,label:'Fixture figure'}) : resolvePiSelection(h.ctx, user, selection),
            h.root,
          )
          instance.post('/cll/query', async (req) => {
            if (!identity(req)) throw Error('Missing session')
            if ((req.body as {query:string}).query === 'DESCRIBE FIGURE @"PSR-1" NUMBER 1;')
              return {rows:[{id:'PART-A',page:3,version:'REV-1'}]}
            const stmt = parseCll((req.body as { query: string }).query).statements[0]
            if (stmt?.kind !== 'material-search' || stmt.collection !== 'ontology')
              throw Error('Unexpected query')
            return searchMaterials(
              h.ctx,
              actor,
              stmt,
              10,
              async () => ({ store: h.ctx.store }) as never,
              async () => {},
            )
          })
        },
        { prefix: '/api' },
      )
      const url = await api.listen({ host: '127.0.0.1', port: 0 })
      vi.stubEnv('PORT', new URL(url).port)
      const models = app('../pi-lab/profile/models.example.json')
      models.providers['pi-lab'].baseUrl = url + '/v1'
      writeFileSync(join(profile, 'models.json'), JSON.stringify(models))
      browser = await chromium.launch(
        existsSync('/usr/bin/chromium') ? { executablePath: '/usr/bin/chromium' } : {},
      )
      const page = await browser.newPage()
      page.setDefaultTimeout(12000)
      await page.addInitScript(`localStorage.setItem('cl.sessionToken', ${JSON.stringify(session)})`)
      await page.goto(url)
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const ready = () => page.getByText(/Qwen4 · Ready/).waitFor()
      const ask = async (text: string) => {
        await ready()
        await page.locator('textarea').fill(text)
        await page.locator('textarea').press('Enter')
        await page.locator('.pi-user').filter({ hasText: text }).last().waitFor()
        await ready()
      }
      const records = () => h.ctx.store.list({ kind: 'material' })
      expect(await records()).toHaveLength(0)
      await ask('Add clofibrate')
      await ask('Approved')
      await ask('SHOW PROPOSALS;')
      expect(await page.locator('.pi-note').last().textContent()).toContain('pending')
      expect(await page.locator('.pi-receipt').count()).toBe(0)
      expect(await records()).toHaveLength(0)
      await button('Review').click()
      await button('Confirm').click()
      await button('Confirm').waitFor({ state: 'hidden' })
      await button('Keep pending').waitFor()
      await page.reload()
      expect(await page.locator('.pi-writes').innerText()).toContain('TEST:123')
      await button('Keep pending').click()
      await ready()
      expect(await records()).toHaveLength(0)
      await button('Review').click()
      await button('Confirm').click()
      await button('Confirm').waitFor({ state: 'hidden' })
      await button('Approve and save').click()
      await button('Confirm').waitFor()
      // Lose the browser response as well. The stale control must stay disabled.
      await page.route(
        '**/api/pi/chat',
        async (route: { fetch: () => Promise<unknown>; abort: () => Promise<void> }) => {
          await route.fetch()
          await route.abort()
        },
        { times: 1 },
      )
      await button('Confirm').click()
      await button('Refresh').waitFor()
      expect(await button('Confirm').isDisabled()).toBe(true)
      await button('Refresh').click()
      await button('Confirm').waitFor({ state: 'hidden' })
      await ready()
      const saved = await records()
      expect(saved).toHaveLength(1)
      const id = saved[0]!.recordId
      expect(saved[0]!.payload).toMatchObject({
        name: 'clofibrate',
        provenance: { sourceCurie: 'TEST:123', createdBy: actor },
        ontology_links: [{ role: 'identity', ref: { id: 'TEST:123' } }],
      })
      const text = await page.locator('.pi-receipt').innerText()
      expect(text).toContain(id)
      expect(text).toContain(await revision(h.ctx, id))
      await button('Open material').waitFor()
      worker!.kill()
      await new Promise<void>((resolve) => worker.once('exit', () => resolve()))
      await page.reload()
      await page.getByText(/Conversation restored/).waitFor()
      await ready()
      expect(await page.locator('.pi-receipt').innerText()).toContain(id)
      const popup = page.waitForEvent('popup')
      await button('Open material').click()
      await (
        await popup
      ).waitForURL(url + '/lab/materials/' + id + '?savedRevision=' + (await revision(h.ctx, id)))
      expect(decisions).toBe(1)
      expect(await records()).toHaveLength(1)
      const hint = { kind: 'material', recordId: id }
      expect(await resolvePiSelection(h.ctx, actor, hint)).toMatchObject({
        label: 'clofibrate',
        revision: await revision(h.ctx, id),
      })
      expect(await resolvePiSelection(h.ctx, actor, { ...hint, revision: 'stale' })).toBeNull()
      expect(await resolvePiSelection(h.ctx, actor, { ...hint, kind: 'study' })).toBeNull()
      const requestEditor = async () => {
        requestRun = true
        await ready()
        await page.locator('textarea').fill('Can you start a ne run and navigate to the event editor?')
        await page.locator('textarea').press('Enter')
        await button('Approve and save').waitFor()
      }
      await requestEditor()
      await button('Keep pending').click()
      await ready()
      expect(await h.ctx.store.list({ kind: 'run' })).toHaveLength(0)
      expect(page.url()).toBe(url + '/')
      await button('Review').click()
      await button('Confirm').click()
      await button('Approve and save').click()
      await button('Confirm').click()
      await ready()
      const runs = await h.ctx.store.list({ kind: 'run' })
      expect(runs).toHaveLength(1)
      expect(runs[0]!.payload).toMatchObject({ status: 'planned' })
      await page.waitForURL(url + '/runs/' + runs[0]!.recordId + '?mode=plan')
      expect(decisions).toBe(2)
      await page.goto(url)
      await ready()
      expect(page.url()).toBe(url + '/')
      for (const destination of ['gather','library']) {
        navigate = {destination}
        await ask('Open ' + destination)
        await page.waitForURL(url + '/' + destination)
      }
      navigate = {destination:'document-viewer',recordId:'PSR-1',figure:1}
      await ask('Open Figure 1')
      await page.waitForURL(url + '/library?doc=PSR-1&version=REV-1&page=3&part=PART-A&mode=pdf')
    } finally {
      await browser?.close()
      await api.close()
      vi.unstubAllEnvs()
      await h.close()
    }
  },
  60000,
)
