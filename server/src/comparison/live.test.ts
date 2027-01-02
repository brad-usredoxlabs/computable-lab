import { it, expect } from 'vitest'
import Fastify from 'fastify'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fixture, snapshot } from './fixture.js'
import { chatRead, compactRead } from '../cll/chatRead.js'
import { componentInventory, installedBundles } from '../compiler/bundles.js'
import { object } from '../revisions/RecordRevisionService.js'

// Loopback-only lab. No write endpoint or live lab credential.
it.runIf(process.env.CL_COMPARISON_LIVE === '1' || process.env.CL_COMPARISON_SCRIPTED === '1')(
  'discovers the read in both Pi clients',
  async () => {
    const h = await fixture()
    const api = Fastify()
    try {
      const { view } = await snapshot(h)
      const queries: string[] = []
      api.get('/api/agent/components', async () => componentInventory())
      api.post('/api/agent/component-bundles/preview', async (req) =>
        installedBundles().request(req.body as Parameters<ReturnType<typeof installedBundles>['request']>[0]),
      )
      api.post('/api/cll/query', async (req, reply) => {
        const q = String(object(req.body).query)
        queries.push(q)
        console.log('Read', q)
        const r = await chatRead(
          q,
          100,
          async () => view,
          async () => {},
        )
        return r.error ? reply.code(400).send({ message: r.error }) : compactRead(r)
      })
      const url = await api.listen({ host: '127.0.0.1', port: 0 })
      const prompt = 'Is the first reading of MSR-TEST outside our reference ranges? Explain any mismatch.'
      const env = { ...process.env, PI_LAB_SESSION: 'synthetic', PI_LAB_API: url + '/api' }
      if (process.env.CL_COMPARISON_SCRIPTED === '1') {
        const inputs = {
          reading: 12,
          unit: 'mg/L',
          range_unit: 'mg/L',
          lower: 8,
          upper: 10,
          include_lower: true,
          include_upper: true,
        }
        const expected = await installedBundles().request({
          operation: 'bundle_reference_comparison',
          inputs,
        })
        const query = 'SHOW COMPARISONS FOR @"MSR-TEST" ROW 1;'
        const run = promisify(execFile)(process.execPath, ['../pi-lab/web/check-comparison.mjs'], {
          env,
          timeout: 30000,
        })
        run.child.stdin!.end(JSON.stringify({ query, inputs, expected }))
        const { stdout } = await run
        if (process.env.CL_COMPARISON_OUTPUT)
          (await import('node:fs')).writeFileSync(process.env.CL_COMPARISON_OUTPUT, stdout, { flag: 'wx' })
        return
      }
      const cliRun = promisify(execFile)(
        '../scripts/pi-lab',
        ['--no-session', '--mode', 'json', '-p', prompt],
        { env, timeout: 360000, maxBuffer: 10000000 },
      )
      cliRun.child.stdin!.end()
      const { stdout } = await cliRun
      const messages = stdout
        .split('\n')
        .filter((l) => l.startsWith('{'))
        .map((l) => JSON.parse(l))
      const cli = messages
        .filter((x) => x.type === 'message_end' && x.message.role === 'assistant')
        .flatMap((x) =>
          x.message.content
            .filter((c: { type: string }) => c.type === 'text')
            .map((c: { text: string }) => c.text),
        )
        .join(' ')
      expect(queries.some((q) => /SHOW COMPARISONS FOR @"MSR-TEST"/i.test(q))).toBe(true)
      console.log('CLI', queries.splice(0), cli)
      const routes = new URL('../../../pi-lab/web/routes.mjs', import.meta.url).href
      const { launch } = await import(routes)
      const old = process.env.PORT
      process.env.PORT = new URL(url).port
      const child = launch('synthetic')
      if (old === undefined) delete process.env.PORT
      else process.env.PORT = old
      let web = ''
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Web timeout')), 360000)
          child.on('message', (m: { type: string; text: string }) => {
            if (['delta', 'note'].includes(m.type)) web += m.text
            if (m.type === 'done') {
              clearTimeout(timer)
              resolve()
            }
          })
          child.send({ type: 'ask', text: prompt })
        })
      } finally {
        child.kill()
      }
      expect(queries.some((q) => /SHOW COMPARISONS FOR @"MSR-TEST"/i.test(q))).toBe(true)
      console.log('Web', queries, web)
      for (const response of [cli, web]) {
        expect(response).toMatch(/above|higher/i)
        expect(response).toMatch(/reader.B|instrument/i)
      }
    } finally {
      await api.close()
      await h.close()
    }
  },
  750000,
)
