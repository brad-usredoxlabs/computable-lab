// Exercise native printing in a disposable profile. Stand in for the OS directory picker with OPFS.
const { chromium } = require('../app/node_modules/@playwright/test')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  assert = require('node:assert/strict')
;(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-cache-'))
  const ext = tmp + '/ext'
  fs.cpSync(path.join(__dirname, '../chromium-gather'), ext, { recursive: true })
  const manifest = JSON.parse(fs.readFileSync(ext + '/manifest.json'))
  manifest.host_permissions = ['https://127.0.0.1/*']
  fs.writeFileSync(ext + '/manifest.json', JSON.stringify(manifest))
  const pdf = fs.readFileSync(path.join(__dirname, '../server/test/fixtures/paper/example.pdf'))
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      tmp + '/key',
      '-out',
      tmp + '/cert',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  )
  const crypto = require('node:crypto')
  const spki = crypto
    .createHash('sha256')
    .update(crypto.createPublicKey(fs.readFileSync(tmp + '/cert')).export({ type: 'spki', format: 'der' }))
    .digest('base64')
  const hits = new Map()
  const server = require('node:https').createServer(
    { cert: fs.readFileSync(tmp + '/cert'), key: fs.readFileSync(tmp + '/key') },
    (req, res) => {
      if (!req.url.startsWith('/main.pdf')) {
        res.writeHead(404)
        res.end()
        return
      }
      const n = (hits.get(req.url) || 0) + 1
      hits.set(req.url, n)
      res.writeHead(n === 1 ? 200 : 403, {
        'Content-Type': 'application/pdf',
        'Cache-Control': req.url.includes('uncached') ? 'no-store' : 'private, max-age=3600',
      })
      res.end(n === 1 ? pdf : 'denied')
    },
  )
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const output = tmp + '/printed'
  fs.mkdirSync(output)
  fs.mkdirSync(tmp + '/profile/Default', { recursive: true })
  fs.writeFileSync(
    tmp + '/profile/Default/Preferences',
    JSON.stringify({
      printing: {
        print_preview_sticky_settings: {
          appState: JSON.stringify({
            recentDestinations: [{ id: 'Save as PDF', origin: 'local', account: '' }],
            selectedDestinationId: 'Save as PDF',
            version: 2,
          }),
        },
      },
      savefile: { default_directory: output },
      download: { default_directory: output },
    }),
  )
  const c = await chromium.launchPersistentContext(tmp + '/profile', {
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    headless: false,
    env: { ...process.env, CUPS_SERVER: tmp + '/no-printers', HOME: tmp },
    args: [
      '--ozone-platform=headless',
      '--kiosk-printing',
      '--ignore-certificate-errors-spki-list=' + spki,
      '--disable-extensions-except=' + ext,
      '--load-extension=' + ext,
    ],
  })
  try {
    const w = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'))
    for (const name of ['uncached']) {
      const page = await c.newPage()
      const suffix = '/main.pdf?token=' + name
      const url = 'https://127.0.0.1:' + server.address().port + suffix
      await page.goto(url)
      await page.waitForFunction(() => document.contentType === 'application/pdf')
      await page.waitForTimeout(500)
      const next = c.waitForEvent('page')
      await w.evaluate(async (url) => {
        const tab = (await chrome.tabs.query({ url: 'https://127.0.0.1/*' })).find((t) => t.url === url)
        await chrome.windows.create({ url: chrome.runtime.getURL('capture.html#' + tab.id), type: 'popup' })
      }, url)
      const capture = await next
      capture.setDefaultTimeout(5000)
      await capture.getByText('Current PDF').waitFor()

      // Instrument only the handoff after the extension has obtained the bytes.
      await capture.evaluate(() => {
        window.open = (url) => {
          const dest = {
            postMessage: async ({ items }) => {
              window.received = {
                name: items[0].file.name,
                acquisition: items[0].acquisition,
                source: items[0].source,
                bytes: [...new Uint8Array(await items[0].file.arrayBuffer())],
              }
            },
          }
          const nonce = url.split('#capture=')[1]
          const add = window.addEventListener.bind(window)
          window.addEventListener = (type, cb) => {
            if (type === 'message')
              queueMicrotask(() =>
                cb({ origin: 'http://computable:5223', source: dest, data: { type: 'cl-ready', nonce } }),
              )
            else add(type, cb)
          }
          return dest
        }
      })
      const opts = await c.newPage()
      await opts.goto(new URL('settings.html', w.url()).href)
      await opts.evaluate(() => {
        window.showDirectoryPicker = async () =>
          (await navigator.storage.getDirectory()).getDirectoryHandle('Prints', { create: true })
      })
      await opts.locator('#choose').click()
      await capture.getByText('Prints', { exact: true }).waitFor()
      await opts.reload()
      await opts.getByText('Selected folder · Prints').waitFor()
      const detected = await capture.evaluate(async (pdfBytes) => {
        const dir = await gatherFolder()
        const put = async (name) => {
          const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
          await w.write(Uint8Array.from(pdfBytes))
          await w.close()
        }
        await put('old.pdf')
        const baseline = await pdfSnapshot(dir)
        await put('a.pdf')
        await put('b.pdf')
        const controller = new AbortController()
        const multiple = await waitForPrint(dir, baseline, controller.signal, () => {})
        controller.abort()
        return [
          multiple.map((f) => f.name).sort(),
          (await waitForPrint(dir, baseline, controller.signal, () => {})).length,
        ]
      }, Array.from(pdf))
      assert.deepEqual(detected, [['a.pdf', 'b.pdf'], 0])
      // A viewer may ignore print() despite successful script injection.
      await capture.evaluate(() => {
        window.restoreScript = chrome.scripting.executeScript
        chrome.scripting.executeScript = async () => []
      })
      await capture.locator('#print').click()
      await capture.getByText(/No new PDF yet.*Ctrl\+P.*Prints/).waitFor()
      await capture.locator('#showPdf').click()
      await capture.getByText('Stop waiting').click()
      await capture.getByText('Stopped watching the folder.').waitFor()
      await capture.evaluate(() => {
        chrome.scripting.executeScript = window.restoreScript
      })
      await capture.locator('#print').click()
      for (let i = 0; i < 60 && !fs.readdirSync(output).length; i++)
        await new Promise((r) => setTimeout(r, 200))

      const file = fs.readdirSync(output).find((n) => n.endsWith('.pdf'))
      assert.ok(file)
      const printed = fs.readFileSync(path.join(output, file))
      const text = execFileSync('pdftotext', ['-', '-'], { input: printed }).toString()
      assert.equal(text.split('\f').length - 1, 2)
      await capture.evaluate(async (bytes) => {
        const dir = await gatherFolder()
        const f = await dir.getFileHandle('printed.pdf', { create: true })
        const stream = await f.createWritable()
        await stream.write(Uint8Array.from(bytes))
        await stream.close()
      }, Array.from(printed))
      await capture.getByText(/Printed copy ready/).waitFor()
      await capture.locator('button[type=submit]').click()
      await capture
        .waitForFunction(() => window.received)
        .catch(async () => {
          throw Error(await capture.locator('body').innerText())
        })
      const result = await capture.evaluate(() => window.received)
      assert.ok(Buffer.from(result.bytes).equals(printed))
      assert.equal(result.acquisition, 'browser-print')
      assert.equal(result.name, 'printed.pdf')
      assert(!result.source.includes('token'))
      assert.equal(hits.get(suffix), 1)
      await capture.close()
      await page.close()
      console.log(name, 'passed')
    }
  } finally {
    await c.close()
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})()
