// Start the CL UI first. All API writes and the publisher are intercepted.
const { chromium } = require('../app/node_modules/@playwright/test')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  assert = require('node:assert/strict')
;(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gather-')),
    ext = tmp + '/ext'
  fs.cpSync(path.join(__dirname, '../chromium-gather'), ext, { recursive: true })
  // Headless Chromium has no toolbar click or permission dialog.
  const m = JSON.parse(fs.readFileSync(ext + '/manifest.json'))
  m.host_permissions = ['https://example.invalid/*']
  fs.writeFileSync(ext + '/manifest.json', JSON.stringify(m))
  const c = await chromium.launchPersistentContext(tmp + '/profile', {
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    headless: true,
    args: ['--headless=new', '--disable-extensions-except=' + ext, '--load-extension=' + ext],
  })
  try {
    c.setDefaultTimeout(12000)
    const w = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'))
    const batch = '0123456789abcdef',
      item = 'abcdef0123456789'
    const pdf = fs.readFileSync(path.join(__dirname, '../server/test/fixtures/paper/example.pdf'))
    let manifest
    const uploads = []
    await c.route('https://example.invalid/**', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<title>A paper</title><article>Paper contents</article><a href="/supp1.csv?token=temporary">Supplement one</a>',
      }),
    )
    await c.route('**/api/**', (r) => {
      const u = new URL(r.request().url())
      if (!u.pathname.startsWith('/api/')) return r.continue()
      let json = {}
      if (p.url().endsWith('/settings')) return r.fulfill({ status: 404, json: { error: 'Not Found' } })
      if (u.pathname === '/api/gather') {
        if (r.request().method() === 'POST') {
          manifest = r.request().postDataJSON()
          json = { id: manifest.id }
        } else
          json = {
            batches: [
              {
                id: batch,
                summary: 'Gather · 1 abstract only',
                items: [
                  {
                    kind: 'url',
                    value: 'https://example.invalid/article',
                    id: item,
                    recordId: 'PSR-example',
                    state: 'abstract-only',
                    name: 'Example paper',
                    route: '/library?doc=PSR-example',
                  },
                ],
              },
            ],
          }
      }
      if (u.pathname === '/api/documents/uploads') uploads.push(r.request().postDataBuffer())
      return r.fulfill({ json })
    })
    const p = await c.newPage()
    await p.goto('http://computable:5223/settings')
    await p.locator('[data-cl-gather-settings]').waitFor()
    const options = c.waitForEvent('page')
    await p.locator('[data-cl-gather-settings]').click()
    const settings = await options
    await settings.getByRole('heading', { name: 'Gather folder' }).waitFor()
    await settings.close()
    await p.goto('http://computable:5223/gather?batch=' + batch)
    const opened = c.waitForEvent('page')
    await p.getByText('Open original article').click()
    const article = await opened
    await article.goto('https://example.invalid/article')
    await article.getByText('Paper contents').waitFor()
    const next = c.waitForEvent('page')
    await w.evaluate(async () => {
      const tab = (await chrome.tabs.query({ url: 'https://example.invalid/*' }))[0]
      await chrome.windows.create({ url: chrome.runtime.getURL('capture.html#' + tab.id), type: 'popup' })
    })
    const x = await next
    await x.waitForSelector('form')
    await x.getByText('Returning to your Gather batch', { exact: false }).waitFor()
    await x
      .locator('input[type=file]')
      .setInputFiles({ name: 'study.pdf', mimeType: 'application/pdf', buffer: pdf })
    await x.getByText('Supplement ·', { exact: false }).click()
    // Extension-origin requests do not use the tab's network interceptor.
    await x.evaluate(() => {
      window.fetch = async (url) => {
        if (url !== 'https://example.invalid/supp1.csv?token=temporary') throw Error('Unexpected URL')
        return new Response('a,b\n1,2', { headers: { 'Content-Type': 'text/csv' } })
      }
    })
    const after = c.waitForEvent('page').catch(() => null)
    await x.locator('button[type=submit]').click()
    const y = await after
    if (!y) throw Error(await x.locator('body').innerText())
    await y.getByLabel('Save study.pdf as').selectOption('pdf')
    await y.getByRole('button', { name: 'Gather 3' }).click()
    for (let i = 0; uploads.length < 3 && i < 100; i++) await y.waitForTimeout(100)
    assert.equal(manifest.parentItem, item)
    assert.equal(JSON.stringify(manifest).includes('temporary'), false)
    assert.deepEqual(
      manifest.items.map((i) => i.attachmentRole),
      [undefined, 'supplement', 'pdf'],
    )
    assert.equal(uploads.length, 3)
    assert.ok(uploads[2].equals(pdf))
    assert.equal(uploads[1].toString(), 'a,b\n1,2')
    assert.equal(uploads[0].toString(), 'Paper contents')
    console.log('Verified Chromium round trip to Gather, parent, text, supplement and exact PDF bytes.')
  } finally {
    await c.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})()
